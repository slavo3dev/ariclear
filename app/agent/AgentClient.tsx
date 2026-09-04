'use client';

// app/agent/AgentClient.tsx
// The Ari Agent page: conversation list, chat, streaming replies.
// Talks only to /api/agent/* (and /api/analyze through a scan proposal card).

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { applyEvent, readEvents } from '@/lib/agent/display';
import {
	CONTEXT_PROMPTS,
	type ConversationSummary,
	type DisplayMessage,
} from '@/lib/agent/types';
import { Composer, ConversationList, MessageList, Starters } from './components/ChatView';

type Props = {
	initialConversationId: string | null;
	initialAsk: string | null;
	initialScanId: string | null;
};

let tempId = 0;
const nextId = () => `local-${++tempId}`;

export function AgentClient({ initialConversationId, initialAsk, initialScanId }: Props) {
	const router = useRouter();
	const [conversations, setConversations] = useState<ConversationSummary[]>([]);
	const [listLoading, setListLoading] = useState(true);
	const [activeId, setActiveId] = useState<string | null>(null);
	const [messages, setMessages] = useState<DisplayMessage[]>([]);
	const [streaming, setStreaming] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [upgrade, setUpgrade] = useState(false);
	const [focusScanId, setFocusScanId] = useState<string | null>(null);
	const [showList, setShowList] = useState(false);
	const abortRef = useRef<AbortController | null>(null);
	const startedRef = useRef(false);

	const loadConversations = useCallback(async () => {
		try {
			const res = await fetch('/api/agent/conversations', { cache: 'no-store' });
			const data = (await res.json().catch(() => ({}))) as { conversations?: ConversationSummary[]; error?: string };
			if (res.ok) setConversations(data.conversations ?? []);
			else if (res.status === 503) setError('Ari is not available right now. Please try again later.');
		} finally {
			setListLoading(false);
		}
	}, []);

	const openConversation = useCallback(
		async (id: string) => {
			abortRef.current?.abort();
			setError(null);
			setUpgrade(false);
			setShowList(false);
			const res = await fetch(`/api/agent/conversations/${id}`, { cache: 'no-store' });
			const data = (await res.json().catch(() => ({}))) as {
				conversation?: ConversationSummary;
				messages?: DisplayMessage[];
				error?: string;
			};
			if (!res.ok || !data.conversation) {
				setError(data.error || 'That conversation could not be opened.');
				return;
			}
			setActiveId(data.conversation.id);
			setMessages(data.messages ?? []);
			setFocusScanId(null);
			router.replace(`/agent?c=${data.conversation.id}`, { scroll: false });
		},
		[router],
	);

	const newConversation = useCallback(() => {
		abortRef.current?.abort();
		setActiveId(null);
		setMessages([]);
		setError(null);
		setUpgrade(false);
		setFocusScanId(null);
		setShowList(false);
		router.replace('/agent', { scroll: false });
	}, [router]);

	const send = useCallback(
		async (text: string, opts: { scanId?: string | null; conversationId?: string | null } = {}) => {
			if (streaming) return;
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

			let conversationId: string | null = null;
			const updateReply = (fn: (m: DisplayMessage) => DisplayMessage) =>
				setMessages((list) => list.map((m) => (m.id === assistantId ? fn(m) : m)));
			const dropEmptyReply = () =>
				setMessages((list) => list.filter((m) => m.id !== assistantId || m.parts.length > 0));

			try {
				const res = await fetch('/api/agent/chat', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						message: text,
						conversationId: opts.conversationId !== undefined ? opts.conversationId : activeId,
						scanId: opts.scanId !== undefined ? opts.scanId : focusScanId,
					}),
					signal: controller.signal,
				});
				if (!res.ok || !res.body) {
					const data = (await res.json().catch(() => ({}))) as { error?: string; requiresUpgrade?: boolean };
					setError(data.error || 'Ari could not answer right now. Please try again.');
					setUpgrade(Boolean(data.requiresUpgrade));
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
							conversationId = event.id;
							setActiveId(event.id);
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
				// Keep the conversation in the address bar so a reload reopens it.
				if (conversationId) window.history.replaceState(null, '', `/agent?c=${conversationId}`);
				void loadConversations();
			}
		},
		[streaming, activeId, focusScanId, loadConversations],
	);

	// First load: the list, then an existing conversation or a contextual
	// question (e.g. "Explain this report" from a scan page). The user's click
	// on that entry point is the intent, so the question is sent once.
	useEffect(() => {
		if (startedRef.current) return;
		startedRef.current = true;
		void loadConversations();
		const prompt = initialAsk ? CONTEXT_PROMPTS[initialAsk] : undefined;
		if (prompt) {
			setFocusScanId(initialScanId);
			router.replace('/agent', { scroll: false });
			void send(prompt, { scanId: initialScanId, conversationId: null });
		} else if (initialConversationId) {
			void openConversation(initialConversationId);
		}
	}, [initialAsk, initialScanId, initialConversationId, loadConversations, openConversation, router, send]);

	const rename = async (id: string, title: string) => {
		const res = await fetch(`/api/agent/conversations/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title }),
		});
		if (res.ok) {
			setConversations((list) => list.map((c) => (c.id === id ? { ...c, title } : c)));
		} else {
			setError('The conversation could not be renamed.');
		}
	};

	// Destructive: ask first.
	const remove = async (id: string) => {
		if (!window.confirm('Delete this conversation? This cannot be undone.')) return;
		const res = await fetch(`/api/agent/conversations/${id}`, { method: 'DELETE' });
		if (!res.ok) {
			setError('The conversation could not be deleted.');
			return;
		}
		setConversations((list) => list.filter((c) => c.id !== id));
		if (id === activeId) newConversation();
	};

	const list = (
		<ConversationList
			conversations={conversations}
			activeId={activeId}
			loading={listLoading}
			onOpen={(id) => void openConversation(id)}
			onNew={newConversation}
			onRename={(id, title) => void rename(id, title)}
			onDelete={(id) => void remove(id)}
		/>
	);

	return (
		<div className='grid gap-4 md:grid-cols-[260px_minmax(0,1fr)]'>
			<div className='hidden md:block md:h-[calc(100vh-10rem)]'>{list}</div>

			<section className='flex min-h-[calc(100vh-10rem)] flex-col rounded-3xl border border-choco-100 bg-cream-50/60'>
				<div className='flex items-center justify-between gap-3 border-b border-choco-100 px-4 py-3'>
					<div className='min-w-0'>
						<p className='text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>Ari Agent · beta</p>
						<p className='truncate text-sm font-semibold text-choco-900'>
							{conversations.find((c) => c.id === activeId)?.title ?? 'New conversation'}
						</p>
					</div>
					<button
						type='button'
						onClick={() => setShowList((v) => !v)}
						className='rounded-full border border-choco-200 px-3 py-1 text-xs text-choco-700 md:hidden'>
						{showList ? 'Close' : 'Conversations'}
					</button>
				</div>
				{showList && <div className='p-3 md:hidden'>{list}</div>}

				<div className='flex-1 overflow-y-auto px-4 py-5 sm:px-6'>
					{messages.length === 0 ? (
						<Starters onPick={(t) => void send(t)} disabled={streaming} />
					) : (
						<MessageList messages={messages} streaming={streaming} error={null} />
					)}
					{error && (
						<p role='alert' className='mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200'>
							{error}{' '}
							{upgrade && (
								<a href='/pricing' className='font-semibold underline'>
									See plans
								</a>
							)}
						</p>
					)}
				</div>

				<div className='border-t border-choco-100 p-3 sm:p-4'>
					<Composer
						onSend={(t) => void send(t)}
						onStop={() => abortRef.current?.abort()}
						streaming={streaming}
						disabled={false}
					/>
				</div>
			</section>
		</div>
	);
}
