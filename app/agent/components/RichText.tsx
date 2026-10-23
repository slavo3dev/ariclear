'use client';

// app/agent/components/RichText.tsx
// Ari's replies, in /agent and in the side panel (both via ChatView's
// MessageList). Rendering is done by the shared Markdown renderer
// (app/components/agent/Markdown.tsx). It is loaded on demand: the panel is
// mounted on every signed-in page, but the Markdown code (react-markdown +
// remark-gfm) is only fetched once there is a reply to show. Until it has
// loaded, the reply is shown as plain, escaped text.

import { lazy, Suspense } from 'react';

const Markdown = lazy(() => import('@/app/components/agent/Markdown').then((m) => ({ default: m.Markdown })));

function PlainText({ text }: { text: string }) {
	return (
		<div className='whitespace-pre-wrap text-sm leading-relaxed text-choco-800 [overflow-wrap:anywhere]'>{text}</div>
	);
}

export function RichText({ text, streaming = false }: { text: string; streaming?: boolean }) {
	return (
		<Suspense fallback={<PlainText text={text} />}>
			<Markdown text={text} streaming={streaming} />
		</Suspense>
	);
}
