// lib/agent/chat.ts
// SERVER ONLY. One chat request to Ari Agent (POST /api/agent/chat), after
// the route has checked the session:
//   validate -> limits (per minute, per day by plan) -> conversation (owned)
//   -> context -> run the agent, streaming NDJSON events -> save the turn.
//
// The response is a stream of JSON lines (AgentStreamEvent). Errors before
// the stream starts are normal JSON responses with a short message.

import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { aiLimits, DAY_MS } from '@/lib/ai/limits';
import { rateLimit, rateLimitAll } from '@/lib/security/rateLimit';
import { getEntitlements } from '@/lib/entitlements.server';
import { createLogger, errorCode } from '@/lib/logger';
import { getAgentModel } from './model';
import { runAgent } from './orchestrator';
import { AGENT_SYSTEM_PROMPT, contextBlock } from './prompt';
import { getWorkspace, workspaceSummary } from './services/workspace';
import { getScanOverview, isUuid, ServiceError, type UserScope } from './services/scans';
import {
	appendMessages,
	countMessages,
	createConversation,
	getConversation,
	loadHistory,
	MAX_MESSAGES_PER_CONVERSATION,
} from './conversations';
import { MAX_USER_MESSAGE_CHARS, type AgentStreamEvent } from './types';

const log = createLogger('agent-chat');

/** Messages per user per minute (any plan). */
export const AGENT_MESSAGES_PER_MINUTE = 10;

const json = (status: number, message: string, extra: Record<string, unknown> = {}) =>
	NextResponse.json({ error: message, ...extra }, { status });

type ChatBody = { message: string; conversationId: string | null; scanId: string | null };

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
	return { message, conversationId, scanId };
}

export async function handleChat(req: Request, userId: string, db: SupabaseClient): Promise<Response> {
	const body = parseChatBody(await req.json().catch(() => null));
	if (typeof body === 'string') return json(400, body);

	const model = getAgentModel();
	if (!model.available()) {
		log.error('agent model not configured');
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
	const limit = await rateLimitAll([
		[`agent:${userId}`, AGENT_MESSAGES_PER_MINUTE, 60_000],
		[`agent-day:${userId}`, perDay, DAY_MS],
	]);
	if (!limit.ok) {
		const daily = limit.retryAfterSec > 60;
		return NextResponse.json(
			{
				error: daily
					? `You have used today’s ${perDay} messages with Ari. Please come back tomorrow.`
					: 'Too many messages. Please wait a moment.',
				rateLimited: true,
				...(daily && !isPaid ? { requiresUpgrade: true } : {}),
			},
			{ status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
		);
	}

	// Conversation: an existing one must be the user's; otherwise start one.
	let conversation;
	try {
		if (body.conversationId) {
			conversation = await getConversation(scope, body.conversationId);
			if (!conversation) return json(404, 'Conversation not found.');
			if ((await countMessages(scope, conversation.id)) >= MAX_MESSAGES_PER_CONVERSATION) {
				return json(409, 'This conversation is full. Start a new one to keep going.');
			}
		} else {
			conversation = await createConversation(userId, body.message.slice(0, 60));
		}
	} catch (err) {
		log.error('conversation unavailable', { code: errorCode(err) });
		return json(503, 'Ari is not available right now.');
	}

	// Context for this turn: the account snapshot and the report the user came from.
	let workspace = 'Account details could not be loaded for this message.';
	try {
		workspace = workspaceSummary(await getWorkspace(scope));
	} catch (err) {
		if (!(err instanceof ServiceError)) log.warn('workspace failed', { code: errorCode(err) });
	}
	let focus: { scanId: string; domain: string } | null = null;
	if (body.scanId) {
		try {
			const s = await getScanOverview(scope, body.scanId);
			focus = { scanId: s.scanId, domain: s.domain };
		} catch {
			focus = null; // not the user's scan, or gone: ignore
		}
	}

	let history;
	try {
		history = model.historyFrom(await loadHistory(scope, conversation.id));
	} catch (err) {
		log.error('history unavailable', { code: errorCode(err) });
		return json(503, 'Ari is not available right now.');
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

			const result = await runAgent({
				model,
				scope,
				system: AGENT_SYSTEM_PROMPT,
				history,
				userTexts: [
					contextBlock({ today: new Date().toISOString().slice(0, 10), workspace, focus }),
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
				log.error('saving turn failed', { code: errorCode(err) });
				emit({ type: 'error', message: 'This reply could not be saved to your history.' });
			}
			log.info('turn', {
				model: model.model,
				steps: result.usage.steps,
				inputTokens: result.usage.inputTokens,
				outputTokens: result.usage.outputTokens,
				cacheReadTokens: result.usage.cacheReadTokens,
			});
			emit({ type: 'done' });
			if (open) controller.close();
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
