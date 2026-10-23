// app/components/agent/markdownText.ts
// Pure helpers for Ari's Markdown renderer (Markdown.tsx). No React here, so
// the rules are easy to test.
//
// Streaming: a reply arrives in pieces, so the text on screen is often
// half-written Markdown. `prepareMarkdown(text, streaming)` makes the partial
// text render calmly:
//   * an unterminated ``` code fence is closed, so the rest of the reply does
//     not flash in and out of a code block;
//   * on the last line, a dangling `**` or a single unmatched backtick is
//     closed, so bold and inline code appear as they are typed instead of as
//     literal symbols that jump when the closing marker arrives;
//   * a trailing partial link `[text](` is cut back to its text.
// A finished reply (streaming = false) is rendered exactly as saved.
//
// Tables need no special handling: a header row without its delimiter row is
// a paragraph until the delimiter arrives, and a partial body row just has
// fewer cells. Wide tables scroll inside their own box (Markdown.tsx).

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** True when the text ends inside an open fenced code block. */
export function hasOpenFence(text: string): boolean {
	let open: string | null = null;
	for (const line of text.split('\n')) {
		const m = FENCE.exec(line);
		if (!m) continue;
		const marker = m[1][0];
		if (open === null) open = marker;
		else if (open === marker) open = null;
	}
	return open !== null;
}

export function prepareMarkdown(text: string, streaming: boolean): string {
	const src = text.replace(/\r\n?/g, '\n');
	if (!streaming) return src;

	if (hasOpenFence(src)) {
		// Inside a code block nothing else needs closing.
		return `${src}${src.endsWith('\n') ? '' : '\n'}\`\`\``;
	}

	const cut = src.lastIndexOf('\n');
	const head = src.slice(0, cut + 1);
	let last = src.slice(cut + 1);

	// A link whose target is still arriving: show only its text for now.
	last = last.replace(/\[([^\]]*)\]\([^)]*$/, '$1');
	// An opening "[" whose text is still arriving.
	last = last.replace(/\[([^\]]*)$/, '$1');

	// Inline code first, so `**` inside code is not counted.
	const ticks = (last.match(/`/g) ?? []).length;
	if (ticks % 2 === 1) last = `${last}\``;
	const outsideCode = last.replace(/`[^`]*`/g, '');
	const bold = (outsideCode.match(/\*\*/g) ?? []).length;
	if (bold % 2 === 1) last = last.endsWith('**') ? last.slice(0, -2) : `${last}**`;

	return head + last;
}

// Elements the renderer may produce. Anything else (raw HTML, images, task
// list checkboxes) is dropped and its text kept.
export const ALLOWED_ELEMENTS = [
	'p',
	'br',
	'hr',
	'strong',
	'em',
	'del',
	'code',
	'pre',
	'blockquote',
	'ul',
	'ol',
	'li',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'a',
	'table',
	'thead',
	'tbody',
	'tr',
	'th',
	'td',
] as const;
