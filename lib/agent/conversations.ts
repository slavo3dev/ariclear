// lib/agent/conversations.ts
// SERVER ONLY. Conversation management for Ari Agent (tables from
// supabase/migrations/20261204000000_ari_agent.sql).
//
// Reads use the user's own client (RLS: own rows only) plus a user_id filter.
// Writes use the service role, always filtered by the user id from the
// session, because client roles cannot write these tables.

import { supabaseAriClearAdmin } from '@/lib/supabase/admin';
import { dbDiag, isUuid, ServiceError, type UserScope } from './services/scans';
import type { NewMessage } from './orchestrator';
import type { StoredMessage } from './model/types';
import {
	MAX_TITLE_CHARS,
	type ConversationSummary,
	type DisplayMessage,
	type DisplayPart,
} from './types';

/** Saved rows per conversation; past it the user starts a new one. */
export const MAX_MESSAGES_PER_CONVERSATION = 200;
const LIST_LIMIT = 50;

type MessageRow = {
	id: string;
	seq: number;
	role: 'user' | 'assistant';
	provider: string;
	content: unknown;
	display: DisplayPart[] | null;
	created_at: string;
};

/** A safe error for the user; the cause (database error code) is for logs. */
const unavailable = (error?: unknown) =>
	new ServiceError('unavailable', 'Conversations are not available right now.', error ? dbDiag(error) : 'db_no_data');

/** A turn claim older than this counts as released (a crashed request). */
export const TURN_LOCK_MS = 5 * 60_000;

export function cleanTitle(raw: string): string {
	const t = raw.replace(/\s+/g, ' ').trim();
	if (!t) return 'New conversation';
	return t.length > MAX_TITLE_CHARS ? `${t.slice(0, MAX_TITLE_CHARS - 1)}…` : t;
}

export async function listConversations(scope: UserScope): Promise<ConversationSummary[]> {
	const { data, error } = await scope.db
		.from('agent_conversations')
		.select('id, title, updated_at')
		.eq('user_id', scope.userId)
		.order('updated_at', { ascending: false })
		.limit(LIST_LIMIT);
	if (error) throw unavailable(error);
	return (data ?? []).map((c: { id: string; title: string; updated_at: string }) => ({
		id: c.id,
		title: c.title,
		updatedAt: c.updated_at,
	}));
}

/** The conversation if it belongs to the user, otherwise null. */
export async function getConversation(scope: UserScope, id: string): Promise<ConversationSummary | null> {
	if (!isUuid(id)) return null;
	const { data, error } = await scope.db
		.from('agent_conversations')
		.select('id, title, updated_at')
		.eq('id', id)
		.eq('user_id', scope.userId)
		.maybeSingle();
	if (error) throw unavailable(error);
	return data ? { id: data.id, title: data.title, updatedAt: data.updated_at } : null;
}

async function loadRows(scope: UserScope, conversationId: string): Promise<MessageRow[]> {
	const { data, error } = await scope.db
		.from('agent_messages')
		.select('id, seq, role, provider, content, display, created_at')
		.eq('conversation_id', conversationId)
		.eq('user_id', scope.userId)
		.order('seq', { ascending: true })
		.limit(MAX_MESSAGES_PER_CONVERSATION + 50);
	if (error) throw unavailable(error);
	return (data ?? []) as MessageRow[];
}

const textOf = (parts: DisplayPart[] | null) =>
	(parts ?? [])
		.filter((p): p is Extract<DisplayPart, { type: 'text' }> => p.type === 'text')
		.map((p) => p.text)
		.join('\n');

/** Saved messages for the model (full history, in order). */
export async function loadHistory(scope: UserScope, conversationId: string): Promise<StoredMessage[]> {
	return (await loadRows(scope, conversationId)).map((r) => ({
		role: r.role,
		provider: r.provider,
		content: r.content,
		text: textOf(r.display),
	}));
}

/**
 * Messages for the UI. Tool-result rows are hidden, and consecutive
 * assistant rows (one per tool round) are shown as one reply.
 */
export function toDisplayMessages(rows: Array<Pick<MessageRow, 'id' | 'role' | 'display' | 'created_at'>>): DisplayMessage[] {
	const out: DisplayMessage[] = [];
	for (const r of rows) {
		if (!r.display) continue;
		const prev = out[out.length - 1];
		if (r.role === 'assistant' && prev?.role === 'assistant') {
			prev.parts.push(...r.display);
		} else {
			out.push({ id: r.id, role: r.role, parts: [...r.display], createdAt: r.created_at });
		}
	}
	return out;
}

export async function loadDisplayMessages(scope: UserScope, conversationId: string): Promise<DisplayMessage[]> {
	return toDisplayMessages(await loadRows(scope, conversationId));
}

export async function countMessages(scope: UserScope, conversationId: string): Promise<number> {
	const { count, error } = await scope.db
		.from('agent_messages')
		.select('id', { count: 'exact', head: true })
		.eq('conversation_id', conversationId)
		.eq('user_id', scope.userId);
	if (error) throw unavailable(error);
	return count ?? 0;
}

export async function createConversation(userId: string, title: string): Promise<ConversationSummary> {
	const { data, error } = await supabaseAriClearAdmin()
		.from('agent_conversations')
		// Created already claimed by the turn that creates it.
		.insert({ user_id: userId, title: cleanTitle(title), turn_started_at: new Date().toISOString() })
		.select('id, title, updated_at')
		.single();
	if (error || !data) throw unavailable(error);
	return { id: data.id, title: data.title, updatedAt: data.updated_at };
}

/** Save a turn's messages in order and bump the conversation. */
export async function appendMessages(
	userId: string,
	conversationId: string,
	provider: string,
	messages: NewMessage[],
): Promise<void> {
	if (messages.length === 0) return;
	const admin = supabaseAriClearAdmin();
	const { error } = await admin.from('agent_messages').insert(
		messages.map((m) => ({
			conversation_id: conversationId,
			user_id: userId,
			role: m.role,
			content: m.content,
			display: m.display,
			provider,
			model: m.model,
			input_tokens: m.inputTokens,
			output_tokens: m.outputTokens,
			cache_read_tokens: m.cacheReadTokens ?? null,
			cache_write_tokens: m.cacheWriteTokens ?? null,
		})),
	);
	if (error) throw unavailable(error);
	await admin
		.from('agent_conversations')
		.update({ updated_at: new Date().toISOString() })
		.eq('id', conversationId)
		.eq('user_id', userId);
}

/** Rename. Returns false when the conversation is not the user's. */
export async function renameConversation(userId: string, id: string, title: string): Promise<ConversationSummary | null> {
	if (!isUuid(id)) return null;
	const { data, error } = await supabaseAriClearAdmin()
		.from('agent_conversations')
		.update({ title: cleanTitle(title) })
		.eq('id', id)
		.eq('user_id', userId)
		.select('id, title, updated_at')
		.maybeSingle();
	if (error) throw unavailable(error);
	return data ? { id: data.id, title: data.title, updatedAt: data.updated_at } : null;
}

/** Delete a conversation and its messages. False when it is not the user's. */
export async function deleteConversation(userId: string, id: string): Promise<boolean> {
	if (!isUuid(id)) return false;
	const { data, error } = await supabaseAriClearAdmin()
		.from('agent_conversations')
		.delete()
		.eq('id', id)
		.eq('user_id', userId)
		.select('id');
	if (error) throw unavailable(error);
	return (data ?? []).length > 0;
}

/**
 * Claim a conversation for one turn: one atomic UPDATE that succeeds only if
 * no other turn is running (or the last claim is stale). False when the
 * conversation is busy or not the user's. The same conversation open in two
 * windows therefore cannot run two turns at once.
 */
export async function claimTurn(userId: string, id: string, now = new Date()): Promise<boolean> {
	if (!isUuid(id)) return false;
	const stale = new Date(now.getTime() - TURN_LOCK_MS).toISOString();
	const { data, error } = await supabaseAriClearAdmin()
		.from('agent_conversations')
		.update({ turn_started_at: now.toISOString() })
		.eq('id', id)
		.eq('user_id', userId)
		.or(`turn_started_at.is.null,turn_started_at.lt.${stale}`)
		.select('id');
	if (error) throw unavailable(error);
	return (data ?? []).length > 0;
}

/** Release a turn claim. Never throws: a stale claim expires on its own. */
export async function releaseTurn(userId: string, id: string): Promise<void> {
	try {
		await supabaseAriClearAdmin()
			.from('agent_conversations')
			.update({ turn_started_at: null })
			.eq('id', id)
			.eq('user_id', userId);
	} catch {
		// expires after TURN_LOCK_MS
	}
}
