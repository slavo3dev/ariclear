// lib/agent/chat.ts
// SERVER ONLY. One chat request to Ari Agent (POST /api/agent/chat), after
// the route has checked the session:
//   validate -> per-minute limit (fail closed) -> conversation checks ->
//   daily quota (counted only for turns that will run; fail closed) ->
//   verified page context ->
//   run the agent, streaming NDJSON events -> save the completed turn ->
//   release the lock.
//
// Diagnostics: every 5xx logs a short `cause` (e.g. db_missing_table:PGRST205,
// config_missing:ANTHROPIC_API_KEY, rate_limit_store_unavailable) so a
// developer can tell a missing migration from an outage. Users only see a
// short message (plus a setup hint outside production).
//
// The response is a stream of JSON lines (AgentStreamEvent). Errors before
// the stream starts are normal JSON responses with a short message.

import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { aiLimits, DAY_MS } from '@/lib/ai/limits';
import { rateLimit } from '@/lib/security/rateLimit';
import { getEntitlements } from '@/lib/entitlements.server';
import { createLogger, errorCode } from '@/lib/logger';
import { getAgentModel } from './model';
import { runAgent } from './orchestrator';
import { AGENT_SYSTEM_PROMPT, contextBlock } from './prompt';
import { getWorkspace, workspaceSummary } from './services/workspace';
import { isUuid, ServiceError, type UserScope } from './services/scans';
import { verifyPageContext, type VerifiedContext } from './services/context';
import { parsePageContext, type AriPageContext } from './pageContext';
import { estimateCostUsd } from './cost';
import {
	appendMessages,
	claimTurn,
	countMessages,
	createConversation,
	getConversation,
	loadHistory,
	MAX_MESSAGES_PER_CONVERSATION,
	releaseTurn,
} from './conversations';
import { MAX_USER_MESSAGE_CHARS, type AgentStreamEvent } from './types';

const log = createLogger('agent-chat');

/** Messages per user per minute (any plan). */
export const AGENT_MESSAGES_PER_MINUTE = 10;

const json = (status: number, message: string, extra: Record<string, unknown> = {}) =>
	NextResponse.json({ error: message, ...extra }, { status });

/** Setup hint for developers; never sent in production. */
const SETUP_HINT =
	'Agent tables or columns are missing: apply supabase/migrations/20261204000000_ari_agent.sql and 20261205000000_scoring_v2_and_agent_turns.sql, then run pnpm agent:doctor.';

/** The cause of a failure, for logs only (no ids, no messages). */
export function causeOf(err: unknown): string {
	if (err instanceof ServiceError) return err.diag ?? err.code;
	return errorCode(err);
}

/** A 503 with a short message; outside production, a setup hint when the schema is missing. */
export function unavailableResponse(cause: string, message = 'Ari is not available right now.') {
	const hint =
		process.env.NODE_ENV !== 'production' && /^db_missing_(table|column)/.test(cause) ? { hint: SETUP_HINT } : {};
	return json(503, message, hint);
}

type ChatBody = {
	message: string;
	conversationId: string | null;
	scanId: string | null;
	context: AriPageContext | null;
};

export function parseChatBody(raw: unknown): ChatBody | string {
	if (!raw || typeof raw !== 'object') return 'Send a message.';
	const b = raw as Record<string, unknown>;
	const message = typeof b.message === 'string' ? b.message.trim() : '';
	if (!message) return 'Send a message.';
	if (message.length > MAX_USER_MESSAGE_CHARS) {
		return `Messages can be up to ${MAX_USER_MESSAGE_CHARS} characters.`;
	}
	const conversationId = b.conversationId == null || b.conversationId === '' ? null : b.conversationId;
	if (conversationId !== null && !isUuid(conversationId)) return 'Unknown conversation.';
	const scanId = b.scanId == null || b.scanId === '' ? null : b.scanId;
	if (scanId !== null && !isUuid(scanId)) return 'Unknown scan.';
	// Page context is optional; a malformed one is ignored, never trusted.
	const context = b.context == null ? null : parsePageContext(b.context);
	return { message, conversationId, scanId, context };
}

function limitsUnavailable(): Response {
	log.error('limits unavailable', { cause: 'rate_limit_store_unavailable' });
	return json(503, 'Ari is not available right now. Please try again in a minute.');
}

function tooMany(retryAfterSec: number, perDay: number, isPaid: boolean): Response {
	const daily = retryAfterSec > 60;
	return NextResponse.json(
		{
			error: daily
				? `You have used today’s ${perDay} messages with Ari. Please come back tomorrow.`
				: 'Too many messages. Please wait a moment.',
			rateLimited: true,
			...(daily && !isPaid ? { requiresUpgrade: true } : {}),
		},
		{ status: 429, headers: { 'Retry-After': String(retryAfterSec) } },
	);
}

export async function handleChat(req: Request, userId: string, db: SupabaseClient): Promise<Response> {
	const body = parseChatBody(await req.json().catch(() => null));
	if (typeof body === 'string') return json(400, body);

	const model = getAgentModel();
	if (!model.available()) {
		log.error('agent model not configured', { cause: `config_missing:${model.configKey ?? 'model'}` });
		return json(503, 'Ari is not available right now.');
	}

	const scope: UserScope = { userId, db };
	const limits = aiLimits();

	let isPaid = false;
	try {
		isPaid = (await getEntitlements(userId)).isPaid;
	} catch {
		return json(500, 'Could not load your plan. Please try again.');
	}
	const perDay = isPaid ? limits.agentMessagesPerDayPaid : limits.agentMessagesPerDayFree;
	if (perDay === 0) {
		return json(403, 'Ari is part of the paid plans.', { requiresUpgrade: true });
	}
	// Per-minute window first (abuse protection; every request counts).
	const minute = await rateLimit(`agent:${userId}`, AGENT_MESSAGES_PER_MINUTE, 60_000, { failClosed: true });
	if (minute.storeUnavailable) return limitsUnavailable();
	if (!minute.ok) return tooMany(minute.retryAfterSec, perDay, isPaid);

	// The daily message quota is counted only for a turn that will run: a
	// request refused for a foreign, full or busy conversation (404/409)
	// does not use one of the day's messages.
	const countDaily = () => rateLimit(`agent-day:${userId}`, perDay, DAY_MS, { failClosed: true });

	// Conversation: an existing one must be the user's and free (turn lock);
	// otherwise start one (created already claimed).
	let conversation;
	try {
		if (body.conversationId) {
			conversation = await getConversation(scope, body.conversationId);
			if (!conversation) return json(404, 'Conversation not found.');
			if ((await countMessages(scope, conversation.id)) >= MAX_MESSAGES_PER_CONVERSATION) {
				return json(409, 'This conversation is full. Start a new one to keep going.');
			}
			if (!(await claimTurn(userId, conversation.id))) {
				return json(409, 'Ari is still answering in another window. Wait for it to finish.', { busy: true });
			}
			const daily = await countDaily();
			if (!daily.ok) {
				await releaseTurn(userId, conversation.id);
				return daily.storeUnavailable ? limitsUnavailable() : tooMany(daily.retryAfterSec, perDay, isPaid);
			}
		} else {
			const daily = await countDaily();
			if (!daily.ok) {
				return daily.storeUnavailable ? limitsUnavailable() : tooMany(daily.retryAfterSec, perDay, isPaid);
			}
			conversation = await createConversation(userId, body.message.slice(0, 60));
		}
	} catch (err) {
		const cause = causeOf(err);
		log.error('conversation unavailable', { cause });
		return unavailableResponse(cause);
	}
	const claimedId = conversation.id;

	// Context for this turn: the account snapshot and the verified page
	// context (or the report the user came from).
	let workspace = 'Account details could not be loaded for this message.';
	let verified: VerifiedContext | null = null;
	let history;
	try {
		try {
			workspace = workspaceSummary(await getWorkspace(scope));
		} catch (err) {
			log.warn('workspace failed', { cause: causeOf(err) });
		}
		verified = await verifyPageContext(scope, body.context, body.scanId);
		history = model.historyFrom(await loadHistory(scope, conversation.id));
	} catch (err) {
		await releaseTurn(userId, claimedId);
		const cause = causeOf(err);
		log.error('history unavailable', { cause });
		return unavailableResponse(cause);
	}

	const conversationId = conversation.id;
	const conversationTitle = conversation.title;
	const encoder = new TextEncoder();

	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			let open = true;
			const emit = (event: AgentStreamEvent) => {
				if (!open) return;
				try {
					controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
				} catch {
					open = false; // the browser went away; keep going to save the turn
				}
			};
			emit({ type: 'conversation', id: conversationId, title: conversationTitle });

			try {
				const result = await runAgent({
					model,
					scope,
					system: AGENT_SYSTEM_PROMPT,
					history,
					userTexts: [
						contextBlock({ today: new Date().toISOString().slice(0, 10), workspace, context: verified }),
						body.message,
					],
					userDisplay: body.message,
					maxSteps: limits.agentMaxSteps,
					emit,
					signal: req.signal,
				});

				try {
					await appendMessages(userId, conversationId, model.provider, result.messages);
				} catch (err) {
					log.error('saving turn failed', { cause: causeOf(err) });
					emit({ type: 'error', message: 'This reply could not be saved to your history.' });
				}
				log.info('turn', {
					model: model.model,
					steps: result.usage.steps,
					complete: result.complete,
					saved: result.messages.length > 0,
					inputTokens: result.usage.inputTokens,
					outputTokens: result.usage.outputTokens,
					cacheReadTokens: result.usage.cacheReadTokens,
					cacheWriteTokens: result.usage.cacheWriteTokens,
					estCostUsd: estimateCostUsd(model.model, result.usage),
				});
			} catch (err) {
				log.error('turn failed', { cause: causeOf(err) });
				emit({ type: 'error', message: 'Ari could not answer right now. Please try again.' });
			} finally {
				await releaseTurn(userId, conversationId);
			}
			emit({ type: 'done' });
			if (open) {
				try {
					controller.close();
				} catch {
					// already closed by the browser
				}
			}
		},
	});

	return new Response(stream, {
		headers: {
			'Content-Type': 'application/x-ndjson; charset=utf-8',
			'Cache-Control': 'no-store',
			'X-Accel-Buffering': 'no',
		},
	});
}

/** Rate limit for the conversation management routes. */
export async function conversationsRateLimit(userId: string) {
	return rateLimit(`agent-conv:${userId}`, 60, 60_000);
}
