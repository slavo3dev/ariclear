'use client';

// app/components/agent/AriPanel.tsx
// The global contextual Ari Assistant: a floating "Ask Ari" button and a
// right-side panel (resizable on desktop, a drawer on phones), available on
// the signed-in app pages and kept open across client navigation (it lives
// in the root layout). It is the same Ari as /agent: same backend routes,
// same conversations, same tools and cards (useAgentChat + ChatView).

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { suggestionsFor } from '@/lib/agent/pageContext';
import { assistantRoute } from '@/lib/agent/panelState';
import { MessageList, Composer, Starters } from '@/app/agent/components/ChatView';
import { useAuth } from '../providers/AuthProvider';
import { useAriState } from './AriContext';
import { useAgentChat } from './useAgentChat';

const PAGE_NAMES: Record<string, string> = {
	dashboard: 'Dashboard',
	scan_new: 'New scan',
	scan_report: 'Report',
	history: 'History',
	brand_awareness: 'Brand alignment',
	pricing: 'Plans',
	other: 'This page',
};

function useDesktop() {
	const [desktop, setDesktop] = useState(false);
	useEffect(() => {
		const mq = window.matchMedia('(min-width: 768px)');
		const on = () => setDesktop(mq.matches);
		on();
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	}, []);
	return desktop;
}

export function AriPanel() {
	const ari = useAriState();
	const { user } = useAuth();
	const pathname = usePathname() ?? '/';
	const desktop = useDesktop();
	const chat = useAgentChat();
	const loaded = useRef(false);
	const [showList, setShowList] = useState(false);

	const visible = Boolean(ari && user && assistantRoute(pathname));
	const open = Boolean(visible && ari?.panel.open);
	const width = ari?.panel.width ?? 420;
	const dispatch = ari?.dispatch;
	const { loadConversations, send } = chat;

	// Load the shared conversation list the first time the panel opens.
	useEffect(() => {
		if (open && !loaded.current) {
			loaded.current = true;
			void loadConversations();
		}
	}, [open, loadConversations]);

	// Reserve room for the panel on desktop so it never covers page controls.
	useEffect(() => {
		const body = document.body;
		if (open && desktop) {
			body.style.paddingRight = `${width}px`;
			body.dataset.ariPanel = 'open';
		} else {
			body.style.paddingRight = '';
			delete body.dataset.ariPanel;
		}
		return () => {
			body.style.paddingRight = '';
			delete body.dataset.ariPanel;
		};
	}, [open, desktop, width]);

	const ask = useCallback(
		(text: string) => {
			void send(text, { context: ari?.buildContext() ?? null });
		},
		[send, ari],
	);

	// "Ask Ari about this" from a page: send the question once.
	const pending = ari?.pendingAsk;
	const consume = ari?.consumeAsk;
	useEffect(() => {
		if (!open || !pending || chat.streaming) return;
		consume?.();
		ask(pending.prompt);
	}, [open, pending, consume, ask, chat.streaming]);

	// Escape closes the panel (keyboard users), unless focus is in a field
	// with its own Escape behaviour (rename input).
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || e.defaultPrevented) return;
			const t = e.target as HTMLElement | null;
			if (t?.tagName === 'INPUT') return;
			dispatch?.({ type: 'close' });
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [open, dispatch]);

	// Resize by dragging the left edge.
	const onResizeStart = (e: React.PointerEvent) => {
		e.preventDefault();
		const move = (ev: PointerEvent) =>
			dispatch?.({ type: 'resize', width: window.innerWidth - ev.clientX, viewport: window.innerWidth });
		const up = () => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
	};

	if (!visible || !ari) return null;

	if (!open) {
		return (
			<button
				type='button'
				onClick={() => dispatch?.({ type: 'open' })}
				data-testid='ari-launcher'
				className='fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-choco-800 py-2 pl-2 pr-4 text-sm font-semibold text-white shadow-lg ring-1 ring-choco-900/10 transition hover:bg-choco-900 sm:bottom-6 sm:right-6'>
				<span className='flex h-8 w-8 items-center justify-center rounded-full bg-cream-50 text-[11px] font-bold text-choco-800'>Ari</span>
				Ask Ari
			</button>
		);
	}

	const ctx = ari.panel.contextCleared ? null : ari.pageContext;
	const issue = ari.selectedIssue;
	const suggestions = suggestionsFor(
		ctx
			? {
					...ctx,
					selectedIssueId: issue?.issueId ?? ctx.selectedIssueId,
					formId: ctx.formId ?? ([...ari.forms.keys()][0] ?? null),
				}
			: null,
	);
	const chip = ctx
		? [
				PAGE_NAMES[ctx.pageType] ?? 'This page',
				ctx.websiteDomain,
				issue ? `Issue: ${issue.title ?? 'selected'}` : null,
			]
				.filter(Boolean)
				.join(' · ')
		: null;
	const title = chat.conversations.find((c) => c.id === chat.activeId)?.title ?? 'New conversation';

	return (
		<>
			{!desktop && (
				<button
					type='button'
					aria-label='Close Ari'
					onClick={() => dispatch?.({ type: 'close' })}
					className='fixed inset-0 z-40 bg-choco-900/30'
				/>
			)}
			<aside
				role='complementary'
				aria-label='Ari assistant'
				data-testid='ari-panel'
				style={desktop ? { width } : undefined}
				className={
					desktop
						? 'fixed right-0 top-0 z-40 flex h-dvh max-w-full flex-col border-l border-choco-100 bg-cream-50 shadow-xl'
						: 'fixed inset-x-0 bottom-0 z-50 flex h-[88dvh] max-w-full flex-col rounded-t-3xl border-t border-choco-100 bg-cream-50 shadow-2xl'
				}>
				{desktop && (
					<div
						role='separator'
						aria-orientation='vertical'
						aria-label='Resize Ari panel'
						onPointerDown={onResizeStart}
						className='absolute left-0 top-0 h-full w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-choco-200'
					/>
				)}

				{/* Header */}
				<div className='flex items-center gap-2 border-b border-choco-100 px-4 py-3'>
					<span className='flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-choco-800 text-[11px] font-bold text-white'>Ari</span>
					<button
						type='button'
						onClick={() => setShowList((v) => !v)}
						aria-expanded={showList}
						aria-label={`Conversation: ${title}. Show conversations`}
						className='min-w-0 flex-1 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-choco-300'>
						<span className='block text-[10px] font-semibold uppercase tracking-[0.12em] text-choco-500'>Ari · beta</span>
						<span className='block truncate text-sm font-semibold text-choco-900'>
							{title} <span className='text-choco-400'>▾</span>
						</span>
					</button>
					<button
						type='button'
						onClick={() => {
							chat.newConversation();
							setShowList(false);
						}}
						className='rounded-full border border-choco-200 px-2.5 py-1 text-xs text-choco-700 hover:bg-white'
						title='New conversation'>
						+ New
					</button>
					<Link
						href={chat.activeId ? `/agent?c=${chat.activeId}` : '/agent'}
						onClick={() => dispatch?.({ type: 'close' })}
						className='rounded-full border border-choco-200 px-2.5 py-1 text-xs text-choco-700 hover:bg-white'
						title='Open the full Ari page'>
						Expand
					</Link>
					<button
						type='button'
						onClick={() => dispatch?.({ type: 'close' })}
						aria-label='Close Ari'
						className='rounded-full px-2 py-1 text-sm text-choco-500 hover:bg-white hover:text-choco-900'>
						✕
					</button>
				</div>

				{showList && (
					<div className='max-h-64 overflow-y-auto border-b border-choco-100 bg-white px-2 py-2'>
						{chat.listLoading && <p className='px-2 py-1 text-xs text-choco-500'>Loading…</p>}
						{!chat.listLoading && chat.conversations.length === 0 && (
							<p className='px-2 py-1 text-xs text-choco-500'>No conversations yet.</p>
						)}
						<ul>
							{chat.conversations.map((c) => (
								<li key={c.id}>
									<button
										type='button'
										onClick={() => {
											setShowList(false);
											void chat.openConversation(c.id);
										}}
										className={`w-full truncate rounded-lg px-2 py-1.5 text-left text-sm ${
											c.id === chat.activeId ? 'bg-cream-100 text-choco-900' : 'text-choco-700 hover:bg-cream-50'
										}`}>
										{c.title}
									</button>
								</li>
							))}
						</ul>
					</div>
				)}

				{/* Active context */}
				<div className='flex items-center gap-2 border-b border-choco-100 px-4 py-2 text-xs'>
					{chip ? (
						<>
							<span
								data-testid='ari-context-chip'
								className='min-w-0 truncate rounded-full bg-white px-2.5 py-1 text-choco-700 ring-1 ring-choco-200'
								title='Ari can see what this page shows (verified by AriClear).'>
								{chip}
							</span>
							<button
								type='button'
								onClick={() => {
									ari.clearIssue();
									dispatch?.({ type: 'clear_context' });
								}}
								aria-label='Remove page context'
								className='shrink-0 rounded-full px-1.5 text-choco-400 hover:text-choco-900'>
								×
							</button>
						</>
					) : (
						<span className='text-choco-500'>
							No page context.{' '}
							{ari.pageContext && (
								<button
									type='button'
									onClick={() => dispatch?.({ type: 'restore_context' })}
									className='font-semibold text-choco-700 underline'>
									Use this page
								</button>
							)}
						</span>
					)}
				</div>

				{/* Messages */}
				<div className='min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4'>
					{chat.loadingConversation ? (
						<p className='text-xs text-choco-500'>Loading conversation…</p>
					) : chat.messages.length === 0 ? (
						<Starters compact items={suggestions} onPick={ask} disabled={chat.streaming || chat.busyElsewhere} />
					) : (
						<MessageList messages={chat.messages} streaming={chat.streaming} error={null} />
					)}
					{chat.error && (
						<p role='alert' className='mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200'>
							{chat.error}{' '}
							{chat.upgrade && (
								<Link href='/pricing' className='font-semibold underline'>
									See plans
								</Link>
							)}
						</p>
					)}
				</div>

				<div className='border-t border-choco-100 p-3'>
					<Composer
						onSend={ask}
						onStop={chat.stop}
						streaming={chat.streaming}
						disabled={chat.busyElsewhere}
						note={chat.busyElsewhere ? 'Ari is answering this conversation in another window.' : null}
					/>
				</div>
			</aside>
		</>
	);
}
