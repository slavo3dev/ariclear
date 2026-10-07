// lib/analysis/evidenceCheck.ts
// Verifies that evidence a model quotes is really on the page. Pure.
//
// A quote counts as verified when, after normalising case, quotes, dashes
// and whitespace, it appears in the page's full visible text (title, meta
// description, headings, navigation and body; not just the part the model
// read). Quotes with an ellipsis are split and every part must be found.
// Very short quotes (under 4 characters) never verify: they prove nothing.

const QUOTES = /[‘’‚‛′`´]/g;
const DQUOTES = /[“”„‟″«»]/g;
const DASHES = /[‐-―−]/g;

export function normalizeForMatch(s: string): string {
	return s
		.normalize('NFKC')
		.replace(QUOTES, "'")
		.replace(DQUOTES, '"')
		.replace(DASHES, '-')
		.replace(/ /g, ' ')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();
}

/** Strip the wrapping a model adds around a quote: quotes, trailing dots. */
function trimQuote(s: string): string {
	return s.replace(/^[\s"'“”‘’«»]+|[\s"'“”‘’«».,;:!?]+$/g, '');
}

export type PageText = {
	/** Normalised full visible text, for matching. */
	normalized: string;
};

export function pageText(parts: Array<string | null | undefined>): PageText {
	return { normalized: normalizeForMatch(parts.filter(Boolean).join('\n')) };
}

export function quoteOnPage(quote: string, page: PageText): boolean {
	const pieces = trimQuote(quote)
		.split(/\.{3}|…/)
		.map((p) => normalizeForMatch(trimQuote(p)))
		.filter((p) => p.length > 0);
	if (pieces.length === 0) return false;
	if (pieces.join('').length < 4) return false;
	let from = 0;
	for (const p of pieces) {
		const at = page.normalized.indexOf(p, from);
		if (at < 0) return false;
		from = at + p.length;
	}
	return true;
}

/** The quotes that are really on the page (trimmed, max `max`). */
export function verifiedQuotes(quotes: string[], page: PageText, max = 3): string[] {
	const out: string[] = [];
	for (const q of quotes) {
		if (out.length >= max) break;
		const t = trimQuote(q).slice(0, 300);
		if (t && quoteOnPage(t, page)) out.push(t);
	}
	return out;
}

/** True when a term (e.g. a "missing keyword") already appears on the page. */
export function termOnPage(term: string, page: PageText): boolean {
	const t = normalizeForMatch(term);
	return t.length > 0 && page.normalized.includes(t);
}
