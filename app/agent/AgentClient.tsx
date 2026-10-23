'use client';

// app/agent/AgentClient.tsx
// The full Ari Agent page: conversation list, chat, streaming replies.
// State and network are shared with the assistant panel through
// useAgentChat (same routes, same conversations).

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CONTEXT_PROMPTS } from '@/lib/agent/types';
import { useAgentChat } from '@/app/components/agent/useAgentChat';
import { Composer, ConversationList, MessageList, Starters } from './components/ChatView';

type Props = {
	initialConversationId: string | null;
	initialAsk: string | null;
	initialScanId: string | null;
};

export function AgentClient({ initialConversationId, initialAsk, initialScanId }: Props) {
	const router = useRouter();
	// A contextual entry point ("Explain this report") focuses its report.
	const [focusScanId, setFocusScanId] = useState<string | null>(() =>
		initialAsk && CONTEXT_PROMPTS[initialAsk] ? initialScanId : null,
	);
	const [showList, setShowList] = useState(false);
	const startedRef = useRef(false);

	// Keep the open conversation in the address bar so a reload reopens it.
	const chat = useAgentChat({
		onActiveChange: (id) => window.history.replaceState(null, '', id ? `/agent?c=${id}` : '/agent'),
	});
	const { loadConversations, openConversation, send } = chat;

	// First load: the list, then an existing conversation or a contextual
	// question (e.g. "Explain this report" from a scan page). The user's click
	// on that entry point is the intent, so the question is sent once.
	useEffect(() => {
		if (startedRef.current) return;
		startedRef.current = true;
		void loadConversations();
		const prompt = initialAsk ? CONTEXT_PROMPTS[initialAsk] : undefined;
		if (prompt) {
			router.replace('/agent', { scroll: false });
			void send(prompt, { scanId: initialScanId, conversationId: null });
		} else if (initialConversationId) {
			void openConversation(initialConversationId);
		}
	}, [initialAsk, initialScanId, initialConversationId, loadConversations, openConversation, router, send]);

	const newConversation = () => {
		chat.newConversation();
		setFocusScanId(null);
		setShowList(false);
	};

	// Destructive: ask first.
	const remove = (id: string) => {
		if (!window.confirm('Delete this conversation? This cannot be undone.')) return;
		void chat.remove(id);
	};

	const list = (
		<ConversationList
			conversations={chat.conversations}
			activeId={chat.activeId}
			loading={chat.listLoading}
			onOpen={(id) => {
				setShowList(false);
				setFocusScanId(null);
				void chat.openConversation(id);
			}}
			onNew={newConversation}
			onRename={(id, title) => void chat.rename(id, title)}
			onDelete={remove}
		/>
	);

	const sendText = (t: string) => void chat.send(t, { scanId: focusScanId });

	return (
		<div className='grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[260px_minmax(0,1fr)]'>
			<div className='hidden md:block md:h-[calc(100vh-10rem)]'>{list}</div>

			<section className='flex min-h-[calc(100vh-10rem)] min-w-0 flex-col rounded-3xl border border-choco-100 bg-cream-50/60'>
				<div className='flex items-center justify-between gap-3 border-b border-choco-100 px-4 py-3'>
					<div className='min-w-0'>
						<p className='text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>Ari Agent · beta</p>
						<p className='truncate text-sm font-semibold text-choco-900'>
							{chat.conversations.find((c) => c.id === chat.activeId)?.title ?? 'New conversation'}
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
					{chat.messages.length === 0 && !chat.loadingConversation ? (
						<Starters onPick={sendText} disabled={chat.streaming || chat.busyElsewhere} />
					) : (
						<MessageList messages={chat.messages} streaming={chat.streaming} error={null} />
					)}
					{chat.error && (
						<p role='alert' className='mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200'>
							{chat.error}{' '}
							{chat.upgrade && (
								<a href='/pricing' className='font-semibold underline'>
									See plans
								</a>
							)}
						</p>
					)}
				</div>

				<div className='border-t border-choco-100 p-3 sm:p-4'>
					<Composer
						onSend={sendText}
						onStop={chat.stop}
						streaming={chat.streaming}
						disabled={chat.busyElsewhere}
						note={chat.busyElsewhere ? 'Ari is answering this conversation in another window.' : null}
					/>
				</div>
			</section>
		</div>
	);
}
