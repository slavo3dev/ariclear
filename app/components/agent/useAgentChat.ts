'use client';

// app/components/agent/useAgentChat.ts
// The one client for Ari Agent's backend, shared by the /agent page and the
// assistant panel: conversation list, open/new/rename/delete, sending a
// message and folding the NDJSON stream into the reply, Stop, and keeping
// several open interfaces in step (BroadcastChannel, lib/agent/sync).
// Both interfaces call the same routes: /api/agent/chat and
// /api/agent/conversations.

import { useCallback, useEffect, useRef, useState } from 'react';
import { applyEvent, readEvents } from '@/lib/agent/display';
import type { AriPageContext } from '@/lib/agent/pageContext';
import { parseSync, SYNC_CHANNEL, syncEffect, type SyncPayload } from '@/lib/agent/sync';
import type { ConversationSummary, DisplayMessage } from '@/lib/agent/types';

let localIds = 0;
const nextId = () => `local-${++localIds}`;

export type SendOptions = {
	scanId?: string | null;
	conversationId?: string | null;
	context?: AriPageContext | null;
};

export function useAgentChat(opts: { onActiveChange?: (id: string | null) => void } = {}) {
	const [conversations, setConversations] = useState<ConversationSummary[]>([]);
	const [listLoading, setListLoading] = useState(true);
	const [activeId, setActiveIdState] = useState<string | null>(null);
	const [messages, setMessages] = useState<DisplayMessage[]>([]);
	const [streaming, setStreaming] = useState(false);
	const [loadingConversation, setLoadingConversation] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [upgrade, setUpgrade] = useState(false);
	const [busyElsewhere, setBusyElsewhere] = useState(false);
	const abortRef = useRef<AbortController | null>(null);
	const activeRef = useRef<string | null>(null);
	const channel = useRef<BroadcastChannel | null>(null);
	const self = useRef(`ui-${Math.random().toString(36).slice(2, 10)}`);
	const onActiveChange = useRef(opts.onActiveChange);
	useEffect(() => {
		onActiveChange.current = opts.onActiveChange;
	});

	const setActiveId = useCallback((id: string | null) => {
		activeRef.current = id;
		setActiveIdState(id);
		onActiveChange.current?.(id);
	}, []);

	const post = useCallback((m: SyncPayload) => {
		try {
			channel.current?.postMessage({ ...m, from: self.current });
		} catch {
			// channel closed
		}
	}, []);

	const loadConversations = useCallback(async () => {
		try {
			const res = await fetch('/api/agent/conversations', { cache: 'no-store' });
			const data = (await res.json().catch(() => ({}))) as { conversations?: ConversationSummary[]; error?: string };
			if (res.ok) setConversations(data.conversations ?? []);
			else if (res.status === 503) setError(data.error || 'Ari is not available right now. Please try again later.');
		} catch {
			// offline: keep the list as it is
		} finally {
			setListLoading(false);
		}
	}, []);

	const openConversation = useCallback(
		async (id: string, o: { silent?: boolean } = {}) => {
			if (!o.silent) {
				abortRef.current?.abort();
				setError(null);
				setUpgrade(false);
				setBusyElsewhere(false);
				setLoadingConversation(true);
			}
			try {
				const res = await fetch(`/api/agent/conversations/${id}`, { cache: 'no-store' });
				const data = (await res.json().catch(() => ({}))) as {
					conversation?: ConversationSummary;
					messages?: DisplayMessage[];
					error?: string;
				};
				if (!res.ok || !data.conversation) {
					if (!o.silent) setError(data.error || 'That conversation could not be opened.');
					return false;
				}
				setMessages(data.messages ?? []);
				if (activeRef.current !== data.conversation.id) setActiveId(data.conversation.id);
				return true;
			} catch {
				if (!o.silent) setError('That conversation could not be opened.');
				return false;
			} finally {
				if (!o.silent) setLoadingConversation(false);
			}
		},
		[setActiveId],
	);

	const newConversation = useCallback(() => {
		abortRef.current?.abort();
		setActiveId(null);
		setMessages([]);
		setError(null);
		setUpgrade(false);
		setBusyElsewhere(false);
	}, [setActiveId]);

	const send = useCallback(
		async (text: string, o: SendOptions = {}) => {
			if (streaming || !text.trim()) return;
			setError(null);
			setUpgrade(false);
			const assistantId = nextId();
			const now = new Date().toISOString();
			setMessages((m) => [
				...m,
				{ id: nextId(), role: 'user', parts: [{ type: 'text', text }], createdAt: now },
				{ id: assistantId, role: 'assistant', parts: [], createdAt: now },
			]);
			setStreaming(true);
			const controller = new AbortController();
			abortRef.current = controller;

			const conversationId = o.conversationId !== undefined ? o.conversationId : activeRef.current;
			let turnId: string | null = conversationId;
			const updateReply = (fn: (m: DisplayMessage) => DisplayMessage) =>
				setMessages((list) => list.map((m) => (m.id === assistantId ? fn(m) : m)));
			const dropEmptyReply = () =>
				setMessages((list) => list.filter((m) => m.id !== assistantId || m.parts.length > 0));
			if (turnId) post({ type: 'turn_start', conversationId: turnId });

			try {
				const res = await fetch('/api/agent/chat', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						message: text,
						conversationId,
						scanId: o.scanId ?? null,
						...(o.context ? { context: o.context } : {}),
					}),
					signal: controller.signal,
				});
				if (!res.ok || !res.body) {
					const data = (await res.json().catch(() => ({}))) as {
						error?: string;
						requiresUpgrade?: boolean;
						busy?: boolean;
					};
					setError(data.error || 'Ari could not answer right now. Please try again.');
					setUpgrade(Boolean(data.requiresUpgrade));
					if (data.busy) setBusyElsewhere(true);
					dropEmptyReply();
					return;
				}

				const reader = res.body.getReader();
				const decoder = new TextDecoder();
				let buffer = '';
				for (;;) {
					const { value, done } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					const { events, rest } = readEvents(buffer);
					buffer = rest;
					for (const event of events) {
						if (event.type === 'conversation') {
							turnId = event.id;
							if (activeRef.current !== event.id) {
								setActiveId(event.id);
								post({ type: 'turn_start', conversationId: event.id });
							}
							setConversations((list) =>
								list.some((c) => c.id === event.id)
									? list
									: [{ id: event.id, title: event.title, updatedAt: new Date().toISOString() }, ...list],
							);
						} else if (event.type === 'error') {
							setError(event.message);
						} else if (event.type !== 'done') {
							updateReply((m) => ({ ...m, parts: applyEvent(m.parts, event) }));
						}
					}
				}
				dropEmptyReply();
			} catch {
				if (!controller.signal.aborted) setError('The connection was interrupted. Please try again.');
				dropEmptyReply();
			} finally {
				setStreaming(false);
				abortRef.current = null;
				if (turnId) {
					post({ type: 'turn_end', conversationId: turnId });
					// Move the conversation to the top locally instead of
					// re-fetching the list (its title is set when it is created
					// and arrives in the `conversation` event). Other tabs reload
					// their list from the turn_end message.
					const at = new Date().toISOString();
					setConversations((list) => {
						const hit = list.find((c) => c.id === turnId);
						return hit ? [{ ...hit, updatedAt: at }, ...list.filter((c) => c.id !== turnId)] : list;
					});
				}
			}
		},
		[streaming, post, setActiveId],
	);

	const stop = useCallback(() => abortRef.current?.abort(), []);

	const rename = useCallback(
		async (id: string, title: string) => {
			const res = await fetch(`/api/agent/conversations/${id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ title }),
			}).catch(() => null);
			if (res?.ok) {
				setConversations((list) => list.map((c) => (c.id === id ? { ...c, title } : c)));
				post({ type: 'changed' });
			} else {
				setError('The conversation could not be renamed.');
			}
		},
		[post],
	);

	// Destructive: the caller asks the user first.
	const remove = useCallback(
		async (id: string) => {
			const res = await fetch(`/api/agent/conversations/${id}`, { method: 'DELETE' }).catch(() => null);
			if (!res?.ok) {
				setError('The conversation could not be deleted.');
				return;
			}
			setConversations((list) => list.filter((c) => c.id !== id));
			post({ type: 'changed' });
			if (id === activeRef.current) newConversation();
		},
		[newConversation, post],
	);

	// Other interfaces (another tab, the panel vs the page).
	useEffect(() => {
		if (typeof BroadcastChannel === 'undefined') return;
		const ch = new BroadcastChannel(SYNC_CHANNEL);
		channel.current = ch;
		ch.onmessage = (e) => {
			const msg = parseSync(e.data);
			if (!msg) return;
			const fx = syncEffect(msg, self.current, activeRef.current);
			if (fx.busy !== undefined) setBusyElsewhere(fx.busy);
			if (fx.reloadConversation && activeRef.current) void openConversation(activeRef.current, { silent: true });
			if (fx.reloadList) void loadConversations();
		};
		return () => {
			ch.close();
			channel.current = null;
		};
	}, [loadConversations, openConversation]);

	// Stop a running stream when the interface goes away.
	useEffect(() => () => abortRef.current?.abort(), []);

	return {
		conversations,
		listLoading,
		activeId,
		messages,
		streaming,
		loadingConversation,
		error,
		setError,
		upgrade,
		busyElsewhere,
		loadConversations,
		openConversation,
		newConversation,
		send,
		stop,
		rename,
		remove,
	};
}

export type AgentChat = ReturnType<typeof useAgentChat>;
