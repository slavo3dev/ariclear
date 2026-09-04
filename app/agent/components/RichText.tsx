// app/agent/components/RichText.tsx
// Renders Ari's replies: paragraphs, bullet and numbered lists, headings,
// **bold**, `code` and Markdown links. No HTML is ever injected (React
// escapes everything). Links are allowed only to AriClear's own pages, so a
// model reply (which can quote website text) cannot send users elsewhere.

import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { isAllowedLink } from '@/lib/agent/display';

function inline(text: string, keyPrefix: string): ReactNode[] {
	const out: ReactNode[] = [];
	const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
	let last = 0;
	let m: RegExpExecArray | null;
	let i = 0;
	while ((m = re.exec(text))) {
		if (m.index > last) out.push(text.slice(last, m.index));
		const key = `${keyPrefix}-${i++}`;
		if (m[2] !== undefined) {
			out.push(<strong key={key} className='font-semibold text-choco-900'>{m[2]}</strong>);
		} else if (m[3] !== undefined) {
			out.push(<code key={key} className='rounded bg-cream-100 px-1 py-0.5 text-[0.85em]'>{m[3]}</code>);
		} else if (isAllowedLink(m[5])) {
			out.push(
				<Link key={key} href={m[5]} className='font-medium text-choco-600 underline underline-offset-2 hover:text-choco-800'>
					{m[4]}
				</Link>,
			);
		} else {
			out.push(m[4]); // not an AriClear page: show the words only
		}
		last = m.index + m[0].length;
	}
	if (last < text.length) out.push(text.slice(last));
	return out;
}

type Block =
	| { kind: 'p'; lines: string[] }
	| { kind: 'ul'; items: string[] }
	| { kind: 'ol'; items: string[] }
	| { kind: 'h'; text: string };

function blocks(text: string): Block[] {
	const out: Block[] = [];
	for (const raw of text.replace(/\r/g, '').split('\n')) {
		const line = raw.trimEnd();
		const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
		const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
		const heading = /^\s*#{1,4}\s+(.*)$/.exec(line);
		const prev = out[out.length - 1];
		if (!line.trim()) {
			out.push({ kind: 'p', lines: [] });
		} else if (heading) {
			out.push({ kind: 'h', text: heading[1] });
		} else if (bullet) {
			if (prev?.kind === 'ul') prev.items.push(bullet[1]);
			else out.push({ kind: 'ul', items: [bullet[1]] });
		} else if (numbered) {
			if (prev?.kind === 'ol') prev.items.push(numbered[1]);
			else out.push({ kind: 'ol', items: [numbered[1]] });
		} else if (prev?.kind === 'p') {
			prev.lines.push(line);
		} else {
			out.push({ kind: 'p', lines: [line] });
		}
	}
	return out.filter((b) => b.kind !== 'p' || b.lines.length > 0);
}

export function RichText({ text }: { text: string }) {
	return (
		<div className='space-y-2 text-sm leading-relaxed text-choco-800'>
			{blocks(text).map((b, bi) => {
				const k = `b${bi}`;
				if (b.kind === 'h') {
					return (
						<p key={k} className='pt-1 font-semibold text-choco-900'>
							{inline(b.text, k)}
						</p>
					);
				}
				if (b.kind === 'ul' || b.kind === 'ol') {
					const List = b.kind === 'ul' ? 'ul' : 'ol';
					return (
						<List key={k} className={`space-y-1 pl-5 ${b.kind === 'ul' ? 'list-disc' : 'list-decimal'}`}>
							{b.items.map((item, ii) => (
								<li key={`${k}-${ii}`}>{inline(item, `${k}-${ii}`)}</li>
							))}
						</List>
					);
				}
				return (
					<p key={k}>
						{b.lines.map((l, li) => (
							<Fragment key={`${k}-${li}`}>
								{li > 0 && <br />}
								{inline(l, `${k}-${li}`)}
							</Fragment>
						))}
					</p>
				);
			})}
		</div>
	);
}
