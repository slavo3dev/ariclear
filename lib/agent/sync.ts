// lib/agent/sync.ts
// Pure helpers for keeping Ari's two interfaces (the /agent page and the
// assistant panel, in any number of tabs) in step. Each interface announces
// on a BroadcastChannel when a turn starts and ends on a conversation; the
// others disable their composer for that conversation and reload it when the
// turn ends. The server's turn lock (lib/agent/conversations claimTurn) is
// the real guard; this only keeps the UI honest.

export const SYNC_CHANNEL = 'ari-agent';

export type SyncMessage =
	| { type: 'turn_start'; conversationId: string; from: string }
	| { type: 'turn_end'; conversationId: string; from: string }
	| { type: 'changed'; from: string };

/** A message before the sender id is added. */
export type SyncPayload = { type: 'turn_start' | 'turn_end'; conversationId: string } | { type: 'changed' };

const ID = /^[0-9a-f-]{36}$/i;

/** Parse a message from the channel (anything else is ignored). */
export function parseSync(raw: unknown): SyncMessage | null {
	if (!raw || typeof raw !== 'object') return null;
	const m = raw as Record<string, unknown>;
	if (typeof m.from !== 'string' || m.from.length > 64) return null;
	if (m.type === 'changed') return { type: 'changed', from: m.from };
	if ((m.type === 'turn_start' || m.type === 'turn_end') && typeof m.conversationId === 'string' && ID.test(m.conversationId)) {
		return { type: m.type, conversationId: m.conversationId, from: m.from };
	}
	return null;
}

export type SyncEffect = { busy?: boolean; reloadConversation?: boolean; reloadList?: boolean };

/** What an interface should do when another one sends `msg`. */
export function syncEffect(msg: SyncMessage, self: string, activeId: string | null): SyncEffect {
	if (msg.from === self) return {};
	if (msg.type === 'changed') return { reloadList: true };
	const mine = msg.conversationId === activeId;
	if (msg.type === 'turn_start') return mine ? { busy: true } : {};
	return mine ? { busy: false, reloadConversation: true, reloadList: true } : { reloadList: true };
}
