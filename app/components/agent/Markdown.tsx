// app/components/agent/Markdown.tsx
// The one Markdown renderer for Ari's replies, used by /agent and by the
// side panel (both render through ChatView's MessageList).
//
// Built on react-markdown + remark-gfm (GFM tables, strikethrough). Safety:
//   * no raw HTML: `skipHtml`, and no rehype-raw; React escapes all text;
//   * only the elements in ALLOWED_ELEMENTS are produced (no images, so no
//     tracking pixels from quoted website text; no checkboxes);
//   * links: only AriClear's own pages (lib/agent/display isAllowedLink, the
//     same policy as before). Any other target (external sites,
//     javascript:, data:, protocol-relative) is rendered as plain words.
// Layout: long words wrap, code blocks and tables scroll inside their own box
// so a reply never widens the panel. Table columns keep their natural width
// (long cells wrap at 18rem) and the table scrolls sideways when needed. Streaming text goes through
// prepareMarkdown (markdownText.ts) to keep half-written Markdown calm.

import Link from 'next/link';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isAllowedLink } from '@/lib/agent/display';
import { ALLOWED_ELEMENTS, prepareMarkdown } from './markdownText';

const REMARK_PLUGINS = [remarkGfm];

/** Keep allowed internal paths; drop everything else (rendered as text). */
function urlTransform(url: string): string {
	return isAllowedLink(url) ? url : '';
}

const COMPONENTS: Components = {
	p: ({ children }) => <p className='[overflow-wrap:anywhere]'>{children}</p>,
	h1: ({ children }) => <h3 className='pt-1 text-base font-semibold text-choco-900'>{children}</h3>,
	h2: ({ children }) => <h3 className='pt-1 text-base font-semibold text-choco-900'>{children}</h3>,
	h3: ({ children }) => <h4 className='pt-1 text-sm font-semibold text-choco-900'>{children}</h4>,
	h4: ({ children }) => <h5 className='pt-1 text-sm font-semibold text-choco-900'>{children}</h5>,
	h5: ({ children }) => <h6 className='pt-1 text-sm font-semibold text-choco-800'>{children}</h6>,
	h6: ({ children }) => <h6 className='pt-1 text-sm font-semibold text-choco-800'>{children}</h6>,
	strong: ({ children }) => <strong className='font-semibold text-choco-900'>{children}</strong>,
	em: ({ children }) => <em className='italic'>{children}</em>,
	ul: ({ children }) => <ul className='list-disc space-y-1 pl-5'>{children}</ul>,
	ol: ({ children }) => <ol className='list-decimal space-y-1 pl-5'>{children}</ol>,
	li: ({ children }) => <li className='[overflow-wrap:anywhere]'>{children}</li>,
	blockquote: ({ children }) => (
		<blockquote className='border-l-2 border-choco-200 pl-3 italic text-choco-700'>{children}</blockquote>
	),
	hr: () => <hr className='border-choco-100' />,
	pre: ({ children }) => (
		<pre className='max-w-full overflow-x-auto rounded-xl bg-cream-100 p-3 text-xs leading-relaxed text-choco-900 ring-1 ring-choco-100 [&>code]:bg-transparent [&>code]:p-0'>
			{children}
		</pre>
	),
	code: ({ children }) => (
		<code className='rounded bg-cream-100 px-1 py-0.5 font-mono text-[0.85em] [overflow-wrap:anywhere]'>{children}</code>
	),
	a: ({ href, children }) =>
		href && isAllowedLink(href) ? (
			<Link href={href} className='font-medium text-choco-600 underline underline-offset-2 hover:text-choco-800'>
				{children}
			</Link>
		) : (
			<span>{children}</span>
		),
	table: ({ children }) => (
		// The table scrolls inside this box; the box is focusable so keyboard
		// users can scroll it too.
		<div
			role='region'
			aria-label='Table'
			tabIndex={0}
			data-md-table=''
			className='max-w-full overflow-x-auto rounded-xl ring-1 ring-choco-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-choco-300'>
			<table className='w-max min-w-full border-collapse text-left text-xs'>{children}</table>
		</div>
	),
	thead: ({ children }) => <thead className='bg-cream-50 text-choco-600'>{children}</thead>,
	th: ({ children, style }) => (
		<th style={style} className='whitespace-nowrap border-b border-choco-100 px-3 py-2 font-semibold'>
			{children}
		</th>
	),
	td: ({ children, style }) => (
		<td style={style} className='max-w-[18rem] border-b border-choco-50 px-3 py-2 align-top text-choco-800 [overflow-wrap:anywhere]'>
			{children}
		</td>
	),
};

export function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
	return (
		<div className='min-w-0 space-y-2 text-sm leading-relaxed text-choco-800' data-ari-markdown=''>
			<ReactMarkdown
				remarkPlugins={REMARK_PLUGINS}
				skipHtml
				allowedElements={ALLOWED_ELEMENTS as unknown as string[]}
				unwrapDisallowed
				urlTransform={urlTransform}
				components={COMPONENTS}>
				{prepareMarkdown(text, streaming)}
			</ReactMarkdown>
		</div>
	);
}
