// lib/report/pdfLayout.ts
// A small flow-layout engine on top of jsPDF for the scan report PDF.
//   * Text is measured (splitTextToSize line count x line height) before it
//     is drawn, and pages break where the content actually runs out, so
//     nothing is cut off and nothing overflows the bottom margin.
//   * Every line drawn is recorded in a layout log (page, y, text), so tests
//     can check pagination and that no text was truncated.
//   * Text is sanitised for the standard PDF fonts (WinAnsi): emoji and
//     symbols those fonts cannot draw are replaced or removed, so they never
//     print as garbage.
// Works in the browser and in Node (tests, sample generation).

import type { jsPDF } from 'jspdf';

export type Rgb = [number, number, number];

export const COLORS = {
	choco: [41, 28, 16] as Rgb,
	chocoSoft: [92, 70, 50] as Rgb,
	muted: [110, 100, 90] as Rgb,
	faint: [160, 150, 140] as Rgb,
	cream: [250, 246, 240] as Rgb,
	creamDark: [240, 232, 220] as Rgb,
	line: [225, 215, 200] as Rgb,
	white: [255, 255, 255] as Rgb,
};

export const PAGE = {
	width: 210,
	height: 297,
	left: 18,
	right: 18,
	top: 24,
	bottom: 20,
} as const;

export const CONTENT_WIDTH = PAGE.width - PAGE.left - PAGE.right;
/** Lowest baseline any text may use. */
export const BOTTOM_LIMIT = PAGE.height - PAGE.bottom;

export type LayoutEntry = {
	page: number;
	x: number;
	y: number;
	text: string;
	size: number;
	kind: 'text' | 'cell';
};

// ─── Text sanitising ────────────────────────────────────────────────────────

const REPLACE: Record<string, string> = {
	'‘': "'",
	'’': "'",
	'‚': "'",
	'‛': "'",
	'“': '"',
	'”': '"',
	'„': '"',
	'′': "'",
	'″': '"',
	'–': '-',
	'—': '-',
	'‒': '-',
	'−': '-',
	'…': '...',
	'•': '-',
	'·': '-',
	'→': '->',
	'←': '<-',
	// Ticks and crosses carry no words of their own: dropped, never reworded.
	'✓': '',
	'✔': '',
	'✗': '',
	'✘': '',
	'☐': '[ ]',
	'☑': '[x]',
	'☒': '[x]',
	' ': ' ',
	' ': ' ',
	' ': ' ',
	' ': ' ',
	' ': ' ',
	' ': ' ',
	'™': '(TM)',
	'€': 'EUR',
};

/**
 * Text the standard PDF fonts can draw: printable ASCII and Latin-1, with
 * common typography mapped to ASCII. Everything else (emoji, symbols, CJK)
 * is removed. Line breaks are kept; other whitespace collapses.
 */
export function pdfText(input: unknown): string {
	if (input === null || input === undefined) return '';
	const s = String(input).normalize('NFC');
	let out = '';
	for (const ch of s) {
		if (ch in REPLACE) {
			out += REPLACE[ch];
			continue;
		}
		const code = ch.codePointAt(0) ?? 0;
		if (ch === '\n') out += '\n';
		else if (ch === '\t' || ch === '\r') out += ' ';
		else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff)) out += ch;
		// everything else (control chars, emoji, variation selectors, ...) is dropped
	}
	return out
		.split('\n')
		.map((l) => l.replace(/[ ]{2,}/g, ' ').trim())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/** True when every character can be drawn by the standard fonts. */
export const isPdfSafe = (s: string) => /^[\n\x20-\x7e\xa1-\xff]*$/.test(s);

// ─── Flow ───────────────────────────────────────────────────────────────────

export type TextOptions = {
	size?: number;
	style?: 'normal' | 'bold' | 'italic' | 'bolditalic';
	color?: Rgb;
	/** Extra left indent in mm. */
	indent?: number;
	/** Width in mm (default: content width minus indent). */
	width?: number;
	/** Space after the block in mm. */
	after?: number;
	/** Minimum lines to keep on the current page before breaking. */
	keepLines?: number;
	align?: 'left' | 'center' | 'right';
};

export const lineHeight = (size: number) => size * 0.3528 * 1.38;

export class Flow {
	readonly doc: jsPDF;
	readonly log: LayoutEntry[] = [];
	y: number = PAGE.top;

	constructor(doc: jsPDF) {
		this.doc = doc;
	}

	get page(): number {
		return this.doc.getCurrentPageInfo().pageNumber;
	}

	get remaining(): number {
		return BOTTOM_LIMIT - this.y;
	}

	newPage() {
		this.doc.addPage();
		this.y = PAGE.top;
	}

	/** Start a new page unless `mm` of space is left. */
	ensure(mm: number) {
		if (this.y + mm > BOTTOM_LIMIT) this.newPage();
	}

	gap(mm: number) {
		this.y += mm;
		if (this.y > BOTTOM_LIMIT) this.newPage();
	}

	setFont(size: number, style: TextOptions['style'] = 'normal', color: Rgb = COLORS.choco) {
		this.doc.setFont('helvetica', style);
		this.doc.setFontSize(size);
		this.doc.setTextColor(color[0], color[1], color[2]);
	}

	/** Lines `text` will take at this size and width (after sanitising). */
	measure(text: string, size: number, width: number, style: TextOptions['style'] = 'normal'): string[] {
		this.doc.setFont('helvetica', style);
		this.doc.setFontSize(size);
		const clean = pdfText(text);
		if (!clean) return [];
		return this.doc.splitTextToSize(clean, width) as string[];
	}

	/** Height in mm of `text` at this size and width. */
	heightOf(text: string, size: number, width: number, style: TextOptions['style'] = 'normal'): number {
		return this.measure(text, size, width, style).length * lineHeight(size);
	}

	/** Draw one already-measured line at the current y (no page logic). */
	private drawLine(line: string, x: number, size: number, align: TextOptions['align']) {
		const baseline = this.y + size * 0.3528;
		const ax = align === 'center' ? PAGE.width / 2 : align === 'right' ? PAGE.width - PAGE.right : x;
		this.doc.text(line, ax, baseline, align && align !== 'left' ? { align } : undefined);
		this.log.push({ page: this.page, x: ax, y: baseline, text: line, size, kind: 'text' });
	}

	/**
	 * A wrapped paragraph. Breaks across pages line by line, keeping at least
	 * `keepLines` lines together at the top of the block.
	 */
	text(text: string, o: TextOptions = {}) {
		const size = o.size ?? 10;
		const indent = o.indent ?? 0;
		const width = o.width ?? CONTENT_WIDTH - indent;
		const lines = this.measure(text, size, width, o.style);
		if (lines.length === 0) return;
		const lh = lineHeight(size);
		this.ensure(Math.min(lines.length, o.keepLines ?? 2) * lh);
		for (const line of lines) {
			if (this.y + lh > BOTTOM_LIMIT) this.newPage();
			this.setFont(size, o.style, o.color);
			this.drawLine(line, PAGE.left + indent, size, o.align);
			this.y += lh;
		}
		this.y += o.after ?? 2;
	}

	/** A label in small caps style followed by wrapped text. */
	field(label: string, value: string | null | undefined, o: { indent?: number } = {}) {
		const v = pdfText(value);
		if (!v) return;
		const indent = o.indent ?? 0;
		this.ensure(lineHeight(8) + 2 * lineHeight(10));
		this.text(label.toUpperCase(), { size: 7.5, style: 'bold', color: COLORS.muted, indent, after: 0.6, keepLines: 3 });
		this.text(v, { size: 10, indent, after: 3 });
	}

	/**
	 * A small upper-case label kept on the same page as the first lines of
	 * the text under it (so no label is ever stranded at a page bottom).
	 */
	labelled(label: string, body: string, o: { indent?: number; labelColor?: Rgb; size?: number; style?: TextOptions['style']; color?: Rgb } = {}) {
		const size = o.size ?? 9.5;
		const indent = o.indent ?? 0;
		const lines = this.measure(body, size, CONTENT_WIDTH - indent, o.style);
		if (!lines.length) return;
		this.ensure(lineHeight(7) + 0.4 + Math.min(lines.length, 2) * lineHeight(size));
		this.text(label.toUpperCase(), { size: 7, style: 'bold', color: o.labelColor ?? COLORS.muted, indent, after: 0.4, keepLines: 99 });
		this.text(body, { size, indent, style: o.style, color: o.color, after: 1.5 });
	}

	/** A bulleted list; each item wraps with a hanging indent. */
	bullets(items: string[], o: { indent?: number; size?: number; color?: Rgb } = {}) {
		const indent = o.indent ?? 0;
		const size = o.size ?? 10;
		for (const item of items) {
			const lines = this.measure(item, size, CONTENT_WIDTH - indent - 5);
			if (!lines.length) continue;
			const lh = lineHeight(size);
			this.ensure(Math.min(lines.length, 2) * lh);
			lines.forEach((line, i) => {
				if (this.y + lh > BOTTOM_LIMIT) this.newPage();
				this.setFont(size, 'normal', o.color ?? COLORS.choco);
				if (i === 0) {
					this.doc.setFillColor(...COLORS.chocoSoft);
					this.doc.circle(PAGE.left + indent + 1.3, this.y + size * 0.3528 * 0.65, 0.6, 'F');
				}
				this.drawLine(line, PAGE.left + indent + 5, size, 'left');
				this.y += lh;
			});
			this.y += 1;
		}
		this.y += 1.5;
	}

	/** A section heading kept together with at least `keepWith` mm of what follows. */
	heading(text: string, level: 1 | 2 | 3 = 1, keepWith = 25) {
		const size = level === 1 ? 16 : level === 2 ? 12.5 : 10.5;
		const before = level === 1 ? 6 : level === 2 ? 4 : 2.5;
		const h = this.heightOf(text, size, CONTENT_WIDTH, 'bold');
		if (this.y > PAGE.top + 0.1) this.y += before;
		this.ensure(h + keepWith);
		this.text(text, { size, style: 'bold', color: COLORS.choco, after: level === 1 ? 1.5 : 1.5, keepLines: 99 });
		if (level === 1) {
			this.doc.setDrawColor(...COLORS.line);
			this.doc.setLineWidth(0.4);
			this.doc.line(PAGE.left, this.y, PAGE.width - PAGE.right, this.y);
			this.y += 4;
		}
	}

	/** Record a table cell drawn by autoTable. */
	logCell(text: string, y: number, size: number) {
		this.log.push({ page: this.page, x: 0, y, text, size, kind: 'cell' });
	}
}
