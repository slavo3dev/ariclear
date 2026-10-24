// The scan report PDF (lib/report/pdf): built in Node from the canonical
// model; the layout log records every line and table cell drawn.
import { describe, expect, it } from 'vitest';
import { buildScanPdf, type BuiltPdf } from '@/lib/report/pdf';
import { BOTTOM_LIMIT, isPdfSafe, PAGE, pdfText, type LayoutEntry } from '@/lib/report/pdfLayout';
import { canonicalFromScanRow, withLiveTechnical, type CanonicalReport } from '@/lib/report/canonical';
import { VISIBILITY_NOT_MEASURED } from '@/lib/report/canonical';
import { legacyRow, stressRow, v2Row } from '../fixtures/reports/rows';

const now = new Date('2026-12-05T12:00:00Z');
const build = (r: CanonicalReport) => buildScanPdf(r, { now });

/** All text drawn (lines joined in order), whitespace-normalised. */
const allText = (layout: LayoutEntry[]) => layout.map((e) => e.text).join(' ').replace(/\s+/g, ' ');
const pageText = (layout: LayoutEntry[], page: number) =>
	allText(layout.filter((e) => e.page === page));
const norm = (s: string) => pdfText(s).replace(/\s+/g, ' ');
const isFooter = (e: LayoutEntry) => /^Page \d+ of \d+$/.test(e.text);

function expectNoOverflow(pdf: BuiltPdf) {
	for (const e of pdf.layout) {
		if (isFooter(e)) continue;
		expect(e.y, `"${e.text.slice(0, 40)}" on page ${e.page}`).toBeLessThanOrEqual(
			e.kind === 'cell' ? PAGE.height - PAGE.bottom + 0.5 : BOTTOM_LIMIT + 0.5,
		);
		expect(e.page).toBeGreaterThanOrEqual(1);
		expect(e.page).toBeLessThanOrEqual(pdf.pageCount);
	}
}

describe('report PDF: legacy scan (shaped like the 2026-12-05 QA report)', async () => {
	const report = canonicalFromScanRow(legacyRow);
	const pdf = await build(report);
	const text = allText(pdf.layout);

	it('shows the issue count on the cover, with severity marked as not rated', () => {
		const cover = pageText(pdf.layout, 1);
		expect(cover).toContain('Issues found: 4');
		expect(cover).toContain('Severity not rated (older scan)');
		expect(cover).toContain('AI Visibility: not measured');
		expect(cover).toContain('Legacy scoring (v1)');
	});

	it('prints the full target audience and every full issue title', () => {
		expect(text).toContain(norm(legacyRow.human_audience as string));
		report.issues.forEach((issue, i) => expect(text).toContain(norm(`${i + 1}. ${issue.title}`)));
	});

	it('never invents a category: older issues say so', () => {
		expect(text).toContain('Not categorised (older scan)');
		expect(text).not.toMatch(/\| ?Accessibility|accessibility \|/);
		expect(text).toContain('Detailed breakdown unavailable');
	});

	it('uses the official terminology only', () => {
		expect(text).toContain('Human Understanding');
		expect(text).toContain('AI Understanding Score');
		expect(text).not.toMatch(/Human Clarity|AI Comprehension|AI-SEO/);
	});

	it('draws a checklist that matches the saved report data', () => {
		const cells = pdf.layout.filter((e) => e.kind === 'cell');
		expect(cells.filter((c) => c.text === 'Marked done')).toHaveLength(2);
		expect(cells.filter((c) => c.text === 'Open')).toHaveLength(2);
		for (const item of report.checklist) {
			expect(allText(cells)).toContain(norm(item.label));
		}
	});

	it('states that technical checks were not stored instead of leaving the section out', () => {
		expect(text).toContain('4. Technical findings');
		expect(text).toContain('Detailed technical checks are not available for this scan');
	});

	it('paginates by content: no text below the bottom margin, page numbers on every page', () => {
		expectNoOverflow(pdf);
		expect(pdf.pageCount).toBeLessThanOrEqual(5);
		const footers = pdf.layout.filter(isFooter).map((e) => e.text);
		expect(footers).toEqual(Array.from({ length: pdf.pageCount }, (_, i) => `Page ${i + 1} of ${pdf.pageCount}`));
	});
});

describe('report PDF: rubric (v2) scan', async () => {
	const report = canonicalFromScanRow(v2Row);
	const pdf = await build(report);
	const text = allText(pdf.layout);

	it('shows the severity table on the cover', () => {
		const cover = pageText(pdf.layout, 1);
		expect(cover).toContain('Issues found: 3');
		expect(cover).toMatch(/High 1 Medium 2 Low 0 Total 3/);
	});

	it('prints both breakdowns with earned and available points', () => {
		expect(text).toContain('Business clarity');
		expect(text).toContain('18.8 / 25');
		expect(text).toContain('Structured data');
		expect(text).toContain('Score: 68/100');
		expect(text).toContain('Score: 75/100');
	});

	it('explains the overall score and lists every measured sub-check with lost points (BUG-025)', () => {
		expect(text).toContain(norm(report.scoreMath.formula));
		const sd = {
			...v2Row,
			analysis: {
				...(v2Row.analysis as object),
				breakdown: {
					...(v2Row.analysis as { breakdown: object }).breakdown,
					ai: (v2Row.analysis as { breakdown: { ai: Array<{ id: string }> } }).breakdown.ai.map((c) =>
						c.id === 'technical_discoverability'
							? { ...c, earned: 6, evidence: ['Sitemap: 0/3', 'Canonical URL: 2/2', 'HTTPS: 2/2', 'Link-preview tags: 1/2', 'llms.txt: could not check'] }
							: c,
					),
				},
			},
		};
		return build(canonicalFromScanRow(sd)).then((p) => {
			const t = allText(p.layout);
			for (const label of ['Sitemap', 'Canonical URL', 'HTTPS', 'Link-preview tags', 'llms.txt']) expect(t).toContain(label);
			expect(t).toContain('could not check (not counted)');
			expect(t).toMatch(/Points lost/);
			expect(t).toMatch(/To earn them/);
		});
	});

	it('prints evidence with its confidence, and flags unverified quotes', () => {
		// A verified quote proves the words are on the page; the finding stays an AI judgement.
		expect(text).toContain('EVIDENCE (QUOTE FOUND ON THE PAGE; THE FINDING IS AN AI JUDGEMENT)');
		expect(text).toContain('"Quality service you can trust"');
		expect(text).toContain('EVIDENCE (AI JUDGEMENT, NO QUOTE)');
	});

	it('lists the stored technical checks with their status', () => {
		expect(text).toContain('Checked at scan time');
		expect(text).toMatch(/Open Graph tags \(link previews\) Sharing Fail/);
	});

	it('includes every issue (even one missing from the saved checklist) in the checklist', () => {
		const cells = pdf.layout.filter((e) => e.kind === 'cell');
		expect(cells.filter((c) => c.text === 'Marked done')).toHaveLength(1);
		expect(cells.filter((c) => c.text === 'Open')).toHaveLength(2);
		expect(allText(cells)).toContain('Open Graph tags are missing');
	});

	it('marks AI Visibility as not measured', () => {
		expect(text).toContain(norm(VISIBILITY_NOT_MEASURED));
	});
});

describe('report PDF: stress (32 issues, long titles and paragraphs)', async () => {
	const report = canonicalFromScanRow(stressRow);
	const pdf = await build(report);
	const text = allText(pdf.layout);

	it('spans as many pages as the content needs without overflow', () => {
		expect(pdf.pageCount).toBeGreaterThan(10);
		expectNoOverflow(pdf);
	});

	it('prints every long issue title in full', () => {
		report.issues.forEach((issue, i) => expect(text).toContain(norm(`${i + 1}. ${issue.title}`)));
		for (let n = 1; n <= 32; n++) expect(text).toContain(`END${n}`);
	});

	it('draws a multi-page checklist that matches the report', () => {
		const cells = pdf.layout.filter((e) => e.kind === 'cell');
		const done = report.checklist.filter((c) => c.checked).length;
		expect(cells.filter((c) => c.text === 'Marked done')).toHaveLength(done);
		expect(cells.filter((c) => c.text === 'Open')).toHaveLength(report.checklist.length - done);
		const pages = new Set(cells.filter((c) => c.text === 'Marked done' || c.text === 'Open').map((c) => c.page));
		expect(pages.size).toBeGreaterThan(1);
	});

	it('sends only characters the PDF fonts can draw', () => {
		for (const e of pdf.layout) expect(isPdfSafe(e.text), e.text).toBe(true);
		expect(text).not.toContain('yes -');
	});
});

describe('report PDF: technical sources', () => {
	it('labels live checks as checked now, not at scan time, and shows "Could not check"', async () => {
		const report = withLiveTechnical(
			canonicalFromScanRow(legacyRow),
			{
				score: 60,
				checks: [
					{ id: 'robots', group: 'AI crawlers', label: 'robots.txt does not block AI search bots', status: 'unknown' as never, impact: 'high', detail: 'robots.txt did not answer in time.' },
					{ id: 'https', group: 'Crawlability', label: 'Served over HTTPS', status: 'pass', impact: 'medium', detail: 'ok' },
				],
			},
			'2026-12-06T08:00:00.000Z',
		);
		const text = allText((await build(report)).layout);
		expect(text).toContain('Checked live on Dec 6, 2026, not at scan time.');
		expect(text).toContain('1 could not be checked');
		expect(text).toContain('Could not check');
		expect(text).not.toMatch(/robots\.txt does not block AI search bots AI crawlers Fail/);
	});
});

describe('pdfText', () => {
	it('maps typography to ASCII and drops emoji and symbols', () => {
		expect(pdfText('“Fast” — done ✓ 🎉 … ☐')).toBe('"Fast" - done ... [ ]');
		expect(pdfText('Café über naïve')).toBe('Café über naïve');
		expect(isPdfSafe(pdfText('⚠️ ℹ️ 😀 →'))).toBe(true);
	});
});
