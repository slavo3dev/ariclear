'use client';

// app/agent/components/ChatView.tsx
// Presentational parts of Ari Agent, shared by the /agent page and the
// assistant panel: conversation list, messages, starters and the composer.
// State and network live in app/components/agent/useAgentChat.

import { useEffect, useRef, useState } from 'react';
import { CardView, Spinner } from './Cards';
import { RichText } from './RichText';
import {
	MAX_USER_MESSAGE_CHARS,
	STARTERS,
	type ConversationSummary,
	type DisplayMessage,
	type DisplayPart,
} from '@/lib/agent/types';

// ─── Conversation list ──────────────────────────────────────────────────────

export function ConversationList({
	conversations,
	activeId,
	loading,
	onOpen,
	onNew,
	onRename,
	onDelete,
}: {
	conversations: ConversationSummary[];
	activeId: string | null;
	loading: boolean;
	onOpen: (id: string) => void;
	onNew: () => void;
	onRename: (id: string, title: string) => void;
	onDelete: (id: string) => void;
}) {
	const [editing, setEditing] = useState<string | null>(null);
	const [draft, setDraft] = useState('');

	return (
		<aside className='flex h-full flex-col rounded-3xl border border-choco-100 bg-white p-3 shadow-sm'>
			<button
				type='button'
				onClick={onNew}
				className='mb-3 w-full rounded-full bg-choco-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-choco-900'>
				+ New conversation
			</button>
			<p className='px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>Conversations</p>
			<div className='-mx-1 flex-1 overflow-y-auto px-1'>
				{loading && <p className='px-2 py-2 text-xs text-choco-500'>Loading…</p>}
				{!loading && conversations.length === 0 && (
					<p className='px-2 py-2 text-xs text-choco-500'>No conversations yet.</p>
				)}
				<ul className='space-y-1'>
					{conversations.map((c) => (
						<li key={c.id}>
							{editing === c.id ? (
								<form
									onSubmit={(e) => {
										e.preventDefault();
										if (draft.trim()) onRename(c.id, draft.trim());
										setEditing(null);
									}}
									className='flex gap-1'>
									<input
										autoFocus
										value={draft}
										maxLength={120}
										onChange={(e) => setDraft(e.target.value)}
										onBlur={() => setEditing(null)}
										aria-label='Conversation title'
										className='w-full rounded-lg border border-choco-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-choco-300'
									/>
								</form>
							) : (
								<div
									className={`group flex items-center gap-1 rounded-xl px-2 py-1.5 text-sm ${
										c.id === activeId ? 'bg-cream-100 text-choco-900' : 'text-choco-700 hover:bg-cream-50'
									}`}>
									<button type='button' onClick={() => onOpen(c.id)} className='min-w-0 flex-1 truncate text-left' title={c.title}>
										{c.title}
									</button>
									<button
										type='button'
										onClick={() => {
											setDraft(c.title);
											setEditing(c.id);
										}}
										className='hidden rounded px-1 text-xs text-choco-400 hover:text-choco-800 group-hover:block'
										aria-label={`Rename ${c.title}`}>
										✎
									</button>
									<button
										type='button'
										onClick={() => onDelete(c.id)}
										className='hidden rounded px-1 text-xs text-choco-400 hover:text-red-600 group-hover:block'
										aria-label={`Delete ${c.title}`}>
										✕
									</button>
								</div>
							)}
						</li>
					))}
				</ul>
			</div>
		</aside>
	);
}

// ─── Messages ───────────────────────────────────────────────────────────────

function ToolStep({ part }: { part: Extract<DisplayPart, { type: 'tool' }> }) {
	return (
		<div className='flex items-center gap-2 text-xs text-choco-600'>
			{part.status === 'running' && <Spinner />}
			{part.status === 'done' && <span className='text-green-600'>✓</span>}
			{part.status === 'error' && <span className='text-red-600'>!</span>}
			<span>{part.label}</span>
			{part.status === 'error' && part.error && <span className='text-red-700'>· {part.error}</span>}
		</div>
	);
}

function AssistantMessage({ parts, streaming }: { parts: DisplayPart[]; streaming: boolean }) {
	const empty = parts.length === 0;
	return (
		<div className='flex gap-3'>
			<div className='flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-choco-800 text-xs font-bold text-white'>
				Ari
			</div>
			<div className='min-w-0 flex-1 space-y-3'>
				{empty && streaming && (
					<div className='flex items-center gap-2 pt-1.5 text-xs text-choco-500'>
						<Spinner /> Thinking…
					</div>
				)}
				{parts.map((p, i) => {
					if (p.type === 'text')
						return p.text.trim() ? (
							<RichText key={i} text={p.text} streaming={streaming && i === parts.length - 1} />
						) : null;
					if (p.type === 'tool') return <ToolStep key={p.id} part={p} />;
					return <CardView key={i} card={p.card} />;
				})}
			</div>
		</div>
	);
}

function UserMessage({ text }: { text: string }) {
	return (
		<div className='flex justify-end'>
			<div className='max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-choco-800 px-4 py-2.5 text-sm text-white'>{text}</div>
		</div>
	);
}

export function MessageList({
	messages,
	streaming,
	error,
}: {
	messages: DisplayMessage[];
	streaming: boolean;
	error: string | null;
}) {
	const end = useRef<HTMLDivElement>(null);
	// Keep the newest text in view while a reply streams in; 'nearest' only
	// scrolls when the end is off screen, so reading older messages is calm.
	useEffect(() => {
		end.current?.scrollIntoView({ block: 'nearest' });
	}, [messages, streaming, error]);

	return (
		<div className='min-w-0 space-y-6' role='log' aria-label='Conversation with Ari' aria-busy={streaming}>
			{messages.map((m, i) =>
				m.role === 'user' ? (
					<UserMessage key={m.id} text={m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')} />
				) : (
					<AssistantMessage key={m.id} parts={m.parts} streaming={streaming && i === messages.length - 1} />
				),
			)}
			{error && (
				<p role='alert' className='rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200'>
					{error}
				</p>
			)}
			<div ref={end} />
		</div>
	);
}

// ─── Empty state and composer ───────────────────────────────────────────────

export function Starters({
	onPick,
	disabled,
	items,
	compact = false,
}: {
	onPick: (text: string) => void;
	disabled: boolean;
	/** Contextual suggestions; the general starters when not given. */
	items?: ReadonlyArray<{ label: string; text: string }>;
	compact?: boolean;
}) {
	const list = items && items.length > 0 ? items : STARTERS;
	if (compact) {
		return (
			<div className='py-4'>
				<p className='text-sm font-semibold text-choco-900'>Ask Ari about this page</p>
				<p className='mt-1 text-xs text-choco-600'>Answers come from your saved scans and this page. Nothing changes without your click.</p>
				<div className='mt-4 flex flex-col gap-2' data-testid='suggestions'>
					{list.map((s) => (
						<button
							key={s.label}
							type='button'
							disabled={disabled}
							onClick={() => onPick(s.text)}
							className='rounded-2xl border border-choco-200 bg-white px-3 py-2 text-left text-sm text-choco-800 transition hover:border-choco-400 hover:bg-cream-50 disabled:opacity-50'>
							{s.label}
						</button>
					))}
				</div>
			</div>
		);
	}
	return (
		<div className='py-6 text-center'>
			<div className='mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-choco-800 text-sm font-bold text-white'>Ari</div>
			<h2 className='mt-4 text-xl font-semibold text-choco-900'>Ask Ari about your website</h2>
			<p className='mx-auto mt-2 max-w-md text-sm text-choco-600'>
				Ari reads your saved scans and explains what visitors and AI systems understand about your business, and what to fix first.
			</p>
			<div className='mx-auto mt-6 flex max-w-2xl flex-wrap justify-center gap-2'>
				{list.map((s) => (
					<button
						key={s.label}
						type='button'
						disabled={disabled}
						onClick={() => onPick(s.text)}
						className='rounded-full border border-choco-200 bg-white px-4 py-2 text-sm text-choco-800 transition hover:border-choco-400 hover:bg-cream-50 disabled:opacity-50'>
						{s.label}
					</button>
				))}
			</div>
		</div>
	);
}

export function Composer({
	onSend,
	onStop,
	streaming,
	disabled,
	note,
}: {
	onSend: (text: string) => void;
	onStop: () => void;
	streaming: boolean;
	disabled: boolean;
	/** Shown under the box, e.g. why sending is disabled. */
	note?: string | null;
}) {
	const [text, setText] = useState('');
	const submit = () => {
		const t = text.trim();
		if (!t || streaming || disabled) return;
		onSend(t);
		setText('');
	};
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				submit();
			}}
			className='rounded-3xl border border-choco-200 bg-white p-2 shadow-sm focus-within:ring-2 focus-within:ring-choco-300'>
			<textarea
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === 'Enter' && !e.shiftKey) {
						e.preventDefault();
						submit();
					}
				}}
				rows={2}
				maxLength={MAX_USER_MESSAGE_CHARS}
				placeholder='Ask about your scans, your website copy, or what to fix next…'
				aria-label='Message to Ari'
				className='w-full resize-none bg-transparent px-3 py-2 text-sm text-choco-900 placeholder:text-choco-400 focus:outline-none'
			/>
			<div className='flex items-center justify-between gap-3 px-2 pb-1'>
				<p className={`text-[11px] ${note ? 'text-amber-700' : 'text-choco-400'}`}>
					{note ?? 'Ari explains your saved scans. AI Visibility is not measured yet.'}
				</p>
				{streaming ? (
					<button
						type='button'
						onClick={onStop}
						aria-label='Stop the reply'
						className='rounded-full border border-choco-300 px-4 py-1.5 text-xs font-semibold text-choco-700 hover:bg-cream-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-choco-300'>
						Stop
					</button>
				) : (
					<button
						type='submit'
						disabled={disabled || !text.trim()}
						className='rounded-full bg-choco-800 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-choco-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-choco-300 disabled:opacity-40'>
						Send
					</button>
				)}
			</div>
		</form>
	);
}
