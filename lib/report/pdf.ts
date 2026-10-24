// lib/report/pdf.ts
// The scan report PDF, built from the canonical report model
// (lib/report/canonical), the same data the report page and Ari Agent read.
//
// Callers must check the `pdf` entitlement first: the saved-scan page gets
// the report from GET /api/scans/[id]/report, which refuses free accounts.
//
// Structure: cover, then
//   1. Executive summary
//   2. Human Understanding
//   3. AI Understanding
//   4. Technical findings
//   5. Prioritised recommendations and action checklist
// AI Visibility is stated as not measured (pillar 3 is not built).
//
// Layout: lib/report/pdfLayout (measured text, page breaks where the content
// runs out, layout log for tests). Tables: jspdf-autotable, called as a
// function (`autoTable(doc, ...)`): its ES module build does not attach
// `doc.autoTable` when bundled, which is why the old PDF lost its cover
// table and checklist.
//
// buildScanPdf() works in the browser and in Node; downloadScanPdf() saves
// the file in the browser.

import type { jsPDF as JsPdfDoc } from 'jspdf';
import type { CellHookData, UserOptions } from 'jspdf-autotable';
import {
	CATEGORY_LABEL,
	EVIDENCE_KIND_LABEL,
	PILLAR_LABEL,
	SEVERITY_LABEL,
	type Severity,
} from '@/lib/analysis/taxonomy';
import { SCORE_LABEL, scoreBand, scoreHex } from '@/lib/score';
import type { CriterionScore } from '@/lib/scoring/types';
import { criterionChecks, issueCounts, type CanonicalReport, type ReportIssue, type StoredCheck } from '@/lib/report/canonical';
import {
	BOTTOM_LIMIT,
	COLORS,
	CONTENT_WIDTH,
	Flow,
	lineHeight,
	PAGE,
	pdfText,
	type LayoutEntry,
	type Rgb,
} from '@/lib/report/pdfLayout';

export type BuiltPdf = {
	doc: JsPdfDoc;
	/** Every text line and table cell drawn, with its page and baseline. */
	layout: LayoutEntry[];
	pageCount: number;
};

export type PdfOptions = {
	/** When the PDF is generated (default: now). Fixed in tests. */
	now?: Date;
};

const SEVERITY_RGB: Record<Severity, Rgb> = {
	critical: [185, 28, 28],
	high: [194, 65, 12],
	medium: [161, 98, 7],
	low: [71, 85, 105],
};

// 'unknown' = the check could not be performed (e.g. robots.txt timed out):
// shown as "Could not check", never as failed or missing.
type Status = StoredCheck['status'] | 'unknown';
const STATUS_LABEL: Record<Status, string> = { pass: 'Pass', warn: 'Warning', fail: 'Fail', unknown: 'Could not check' };
const STATUS_RGB: Record<Status, Rgb> = {
	pass: [21, 128, 61],
	warn: [161, 98, 7],
	fail: [185, 28, 28],
	unknown: [110, 100, 90],
};
const STATUS_ORDER: Status[] = ['fail', 'warn', 'unknown', 'pass'];

function hexRgb(hex: string): Rgb {
	const h = hex.replace('#', '');
	return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const fmtDate = (iso: string | Date) => {
	const d = typeof iso === 'string' ? new Date(iso) : iso;
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
};

const band = (score: number) => SCORE_LABEL[scoreBand(score)];

// ─── Tables ─────────────────────────────────────────────────────────────────

type TableOpts = Omit<UserOptions, 'startY' | 'margin'> & {
	/** Called for every body cell after it is drawn. */
	onBodyCell?: (data: CellHookData) => void;
};

async function table(flow: Flow, opts: TableOpts) {
	const { autoTable } = await import('jspdf-autotable');
	const { onBodyCell, ...rest } = opts;
	flow.ensure(22);
	autoTable(flow.doc, {
		startY: flow.y,
		margin: { left: PAGE.left, right: PAGE.right, top: PAGE.top, bottom: PAGE.bottom },
		showHead: 'everyPage',
		rowPageBreak: 'avoid',
		theme: 'grid',
		styles: {
			font: 'helvetica',
			fontSize: 8.5,
			cellPadding: 1.8,
			textColor: COLORS.choco,
			lineColor: COLORS.line,
			lineWidth: 0.2,
			overflow: 'linebreak',
			valign: 'top',
		},
		headStyles: { fillColor: COLORS.choco, textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
		alternateRowStyles: { fillColor: COLORS.cream },
		...rest,
		didDrawCell: (data) => {
			const text = (data.cell.text ?? []).join(' ').trim();
			if (text) flow.logCell(text, data.cell.y + data.cell.height, data.cell.styles.fontSize);
			if (data.section === 'body') onBodyCell?.(data);
		},
	});
	const last = (flow.doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
	flow.y = (last?.finalY ?? flow.y) + 4;
	if (flow.y > BOTTOM_LIMIT) flow.newPage();
}

// ─── Small drawing helpers ──────────────────────────────────────────────────

/** A filled pill with measured width; returns its width. */
function pill(flow: Flow, x: number, y: number, label: string, fill: Rgb, textColor: Rgb = COLORS.white): number {
	const doc = flow.doc;
	const text = pdfText(label);
	doc.setFont('helvetica', 'bold');
	doc.setFontSize(7.5);
	const w = doc.getTextWidth(text) + 4;
	doc.setFillColor(...fill);
	doc.roundedRect(x, y, w, 4.6, 1.2, 1.2, 'F');
	doc.setTextColor(...textColor);
	doc.text(text, x + 2, y + 3.25);
	flow.log.push({ page: flow.page, x, y: y + 3.25, text, size: 7.5, kind: 'text' });
	return w;
}

function scoreTile(flow: Flow, x: number, y: number, w: number, label: string, score: number | null) {
	const doc = flow.doc;
	doc.setFillColor(...COLORS.cream);
	doc.setDrawColor(...COLORS.line);
	doc.setLineWidth(0.3);
	doc.roundedRect(x, y, w, 30, 2, 2, 'FD');
	if (score !== null) {
		doc.setFillColor(...hexRgb(scoreHex(score)));
		doc.rect(x, y + 27.5, w * (Math.max(0, Math.min(100, score)) / 100), 2.5, 'F');
	}
	const cx = x + w / 2;
	const put = (text: string, ty: number, size: number, style: 'normal' | 'bold', color: Rgb) => {
		const t = pdfText(text);
		doc.setFont('helvetica', style);
		doc.setFontSize(size);
		doc.setTextColor(...color);
		const lines = doc.splitTextToSize(t, w - 4) as string[];
		lines.forEach((line, i) => {
			doc.text(line, cx, ty + i * lineHeight(size), { align: 'center' });
			flow.log.push({ page: flow.page, x: cx, y: ty + i * lineHeight(size), text: line, size, kind: 'text' });
		});
	};
	put(label, y + 5.5, 7.5, 'bold', COLORS.muted);
	put(score === null ? 'n/a' : String(score), y + 18.5, 20, 'bold', COLORS.choco);
	put(score === null ? 'not measured' : band(score), y + 24.5, 7.5, 'normal', COLORS.muted);
}

/** A boxed note (e.g. AI Visibility not measured). */
function noteBox(flow: Flow, title: string, body: string) {
	const size = 9;
	const bodyLines = flow.measure(body, size, CONTENT_WIDTH - 8);
	const h = 6 + lineHeight(10) + bodyLines.length * lineHeight(size) + 3;
	flow.ensure(h + 2);
	const top = flow.y;
	flow.doc.setFillColor(...COLORS.cream);
	flow.doc.setDrawColor(...COLORS.line);
	flow.doc.setLineWidth(0.3);
	flow.doc.roundedRect(PAGE.left, top, CONTENT_WIDTH, h, 2, 2, 'FD');
	flow.y = top + 3;
	flow.text(title, { size: 10, style: 'bold', indent: 4, after: 0.5, keepLines: 99 });
	flow.text(body, { size, indent: 4, color: COLORS.chocoSoft, after: 0, keepLines: 99 });
	flow.y = top + h + 4;
}

// ─── Sections ───────────────────────────────────────────────────────────────

function cover(flow: Flow, r: CanonicalReport, now: Date) {
	const doc = flow.doc;
	doc.setFillColor(...COLORS.choco);
	doc.rect(0, 0, PAGE.width, 46, 'F');
	flow.y = 14;
	flow.text('AriClear', { size: 26, style: 'bold', color: COLORS.white, after: 1 });
	flow.text('Website Understanding Report', { size: 12, color: COLORS.creamDark, after: 0 });
	flow.y = 56;

	flow.text(r.domain, { size: 20, style: 'bold', after: 1 });
	flow.text(r.url, { size: 9.5, color: COLORS.muted, after: 1 });
	flow.text(`Scanned ${fmtDate(r.scannedAt)} - report generated ${fmtDate(now)}`, {
		size: 9.5,
		color: COLORS.muted,
		after: 6,
	});

	// Score tiles
	const gap = 4;
	const w = (CONTENT_WIDTH - gap * 3) / 4;
	const top = flow.y;
	scoreTile(flow, PAGE.left, top, w, 'Overall', r.scores.overall);
	scoreTile(flow, PAGE.left + (w + gap), top, w, 'Human Understanding', r.scores.human);
	scoreTile(flow, PAGE.left + 2 * (w + gap), top, w, 'AI Understanding', r.scores.ai);
	scoreTile(flow, PAGE.left + 3 * (w + gap), top, w, 'Technical readiness', r.scores.technical);
	flow.y = top + 30 + 5;

	flow.text(
		`Scoring method: ${r.scoring.label}.${
			r.scoring.legacy
				? ' Scores from this method are not directly comparable with scores from the rubric method (v2).'
				: ` Each pillar score is the sum of rubric points earned (criterion points rounded to 0.1, the sum to a whole number); the breakdown is in sections 2 and 3. ${r.scoreMath.formula}.`
		}`,
		{ size: 8.5, color: COLORS.muted, after: 5 },
	);
}

async function coverIssues(flow: Flow, r: CanonicalReport) {
	const c = issueCounts(r);
	flow.text(`Issues found: ${c.total}`, { size: 13, style: 'bold', after: 1.5, keepLines: 99 });
	if (c.total === 0) {
		flow.text('No issues were recorded for this scan.', { size: 10, after: 4 });
		return;
	}
	if (r.scoring.legacy || c.unrated === c.total) {
		flow.text(
			`Severity not rated (older scan). ${c.done} of ${c.total} marked as done.`,
			{ size: 10, color: COLORS.chocoSoft, after: 5 },
		);
		return;
	}
	const rows = (['critical', 'high', 'medium', 'low'] as const).map((s) => [SEVERITY_LABEL[s], String(c[s])]);
	if (c.unrated) rows.push(['Not rated', String(c.unrated)]);
	rows.push(['Total', String(c.total)]);
	await table(flow, {
		head: [['Severity', 'Issues']],
		body: rows,
		tableWidth: 80,
		columnStyles: { 1: { halign: 'right', cellWidth: 22 } },
	});
	flow.text(`${c.done} of ${c.total} marked as done.`, { size: 9, color: COLORS.muted, after: 4 });
}

function contents(flow: Flow) {
	flow.ensure(40);
	flow.text('IN THIS REPORT', { size: 7.5, style: 'bold', color: COLORS.muted, after: 1, keepLines: 99 });
	[
		'1. Executive summary',
		'2. Human Understanding',
		'3. AI Understanding',
		'4. Technical findings',
		'5. Prioritised recommendations and action checklist',
	].forEach((line) => flow.text(line, { size: 10, after: 0.8 }));
}

function executiveSummary(flow: Flow, r: CanonicalReport) {
	flow.heading('1. Executive summary');
	const s = r.scores;
	const tech = s.technical === null ? 'not available' : `${s.technical}/100 (${band(s.technical)})`;
	flow.text(
		`AriClear reviewed ${r.url} on ${fmtDate(r.scannedAt)}. The overall score is ${s.overall}/100 (${band(s.overall)}): Human Understanding ${s.human}/100 (${band(s.human)}) and AI Understanding ${s.ai}/100 (${band(s.ai)}). Technical readiness: ${tech}.`,
		{ size: 10, after: 3 },
	);
	flow.field('What a first-time visitor takes away', r.human.firstImpression);
	flow.field('How AI summarises the business', r.ai.summary);
	const top = r.issues.filter((i) => !i.done).slice(0, 3);
	if (top.length) {
		flow.text('TOP PRIORITIES', { size: 7.5, style: 'bold', color: COLORS.muted, after: 0.6, keepLines: 3 });
		flow.bullets(top.map((i) => (i.severity ? `${i.title} (${SEVERITY_LABEL[i.severity]})` : i.title)));
	}
	const marked = r.issues.filter((i) => i.done).length;
	if (marked) {
		flow.text(
			`${marked} issue${marked === 1 ? ' is' : 's are'} marked done by you. A tick is not verified: the scores and findings above are from the scan, and a new scan will show whether the change is picked up.`,
			{ size: 8.5, color: COLORS.muted, after: 3 },
		);
	}
	if (r.review?.truncated) {
		flow.text(
			`Coverage: the analysis reviewed the first ${r.review.reviewedChars.toLocaleString('en-US')} of ${r.review.totalChars.toLocaleString('en-US')} characters of visible text. Content beyond that was not inspected and is never reported as missing.`,
			{ size: 8.5, color: COLORS.muted, after: 3 },
		);
	}
	flow.text('AI Visibility: not measured (see the cover).', { size: 8.5, color: COLORS.muted, after: 3 });
}

async function breakdownTable(flow: Flow, criteria: CriterionScore[] | null, total: number) {
	if (!criteria) {
		flow.text(
			'Detailed breakdown unavailable: this scan was scored with the legacy method (v1), which stored only the final score. Run a new scan for a breakdown.',
			{ size: 9, color: COLORS.muted, after: 3 },
		);
		return;
	}
	const earned = criteria.reduce((a, c) => a + c.earned, 0);
	const available = criteria.reduce((a, c) => a + c.available, 0);
	await table(flow, {
		head: [['Criterion', 'How it is assessed', 'Points', 'Why']],
		body: [
			...criteria.map((c) => [
				pdfText(c.label),
				c.method === 'deterministic' ? 'Measured check' : 'Assessed with evidence',
				`${round1(c.earned)} / ${c.available}`,
				pdfText(criterionWhy(c)),
			]),
			['Total', '', `${round1(earned)} / ${available}`, `Score: ${total}/100`],
		],
		columnStyles: {
			0: { cellWidth: 38, fontStyle: 'bold' },
			1: { cellWidth: 28 },
			2: { cellWidth: 18, halign: 'right' },
		},
		didParseCell: (d) => {
			if (d.section === 'body' && d.row.index === criteria.length) {
				d.cell.styles.fontStyle = 'bold';
				d.cell.styles.fillColor = COLORS.creamDark;
			}
		},
	});
}

const round1 = (n: number) => (Math.round(n * 10) / 10).toString();

/** Every sub-check, why points were lost and how to earn them (BUG-025). */
function criterionWhy(c: CriterionScore): string {
	const parts: string[] = [];
	if (c.method === 'deterministic') {
		const checks = criterionChecks(c);
		if (checks.length) {
			parts.push(
				`Checks: ${checks
					.map((k) => (k.got === null ? `${k.label}: could not check (not counted)` : `${k.label}: ${round1(k.got)}/${k.points}`))
					.join('; ')}.`,
			);
		} else parts.push(c.note);
	} else {
		parts.push(c.rating === null ? c.note : `Rated ${round1(c.rating)} of 4. ${c.note}`);
		if (c.evidence.length) parts.push(`Evidence: ${c.evidence.map((e) => `"${e}"`).join('; ')}.`);
	}
	const lost = Math.round((c.available - c.earned) * 10) / 10;
	if (lost > 0) {
		const gap = c.gap?.trim();
		parts.push(`Points lost (${lost}): ${gap || 'the rating is below the top level; no further reason was recorded for this older scan.'}`);
		if (c.fix?.trim()) parts.push(`To earn them: ${c.fix.trim()}`);
	}
	return parts.join(' ');
}

async function issueSummaryTable(flow: Flow, issues: ReportIssue[], note: string) {
	if (!issues.length) {
		flow.text(note, { size: 9, color: COLORS.muted, after: 3 });
		return;
	}
	await table(flow, {
		head: [['Issue', 'Severity', 'Category']],
		body: issues.map((i) => [
			pdfText(i.title),
			i.severity ? SEVERITY_LABEL[i.severity] : 'Not rated',
			i.category ? CATEGORY_LABEL[i.category] : 'Not categorised',
		]),
		columnStyles: { 1: { cellWidth: 22 }, 2: { cellWidth: 44 } },
	});
	flow.text('Full details, evidence and fixes are in section 5.', { size: 8.5, color: COLORS.muted, after: 3 });
}

async function humanSection(flow: Flow, r: CanonicalReport) {
	flow.heading('2. Human Understanding');
	flow.text(
		`Score: ${r.scores.human}/100 (${band(r.scores.human)}). Can a first-time visitor tell what the business does, who it is for, and what to do next?`,
		{ size: 10, after: 3 },
	);
	await breakdownTable(flow, r.breakdown?.human ?? null, r.scores.human);
	flow.field('First impression', r.human.firstImpression);
	flow.field('Value proposition (as understood)', r.human.valueProposition);
	flow.field('Likely audience', r.human.audience);
	if (r.human.confusions.length) {
		flow.text('POINTS OF CONFUSION', { size: 7.5, style: 'bold', color: COLORS.muted, after: 0.6, keepLines: 3 });
		flow.bullets(r.human.confusions);
	}
	if (r.copy.headline || r.copy.subheadline || r.copy.cta) {
		flow.heading('Suggested copy', 3, 18);
		flow.field('Headline', r.copy.headline);
		flow.field('Subheadline', r.copy.subheadline);
		flow.field('Call to action', r.copy.cta);
		if (r.copyWarnings.length) {
			flow.text(`Note on this copy: ${r.copyWarnings.join(' ')}`, { size: 8.5, color: COLORS.muted, after: 3 });
		}
	}
	flow.heading('Human Understanding issues', 3, 18);
	if (r.scoring.legacy) {
		flow.text('Older scan: issues were not assigned to a pillar. All issues are listed in section 5.', {
			size: 9,
			color: COLORS.muted,
			after: 3,
		});
	} else {
		await issueSummaryTable(
			flow,
			r.issues.filter((i) => i.pillar === 'human_understanding'),
			'No Human Understanding issues were recorded.',
		);
	}
}

async function aiSection(flow: Flow, r: CanonicalReport) {
	flow.heading('3. AI Understanding');
	flow.text(
		`AI Understanding Score: ${r.scores.ai}/100 (${band(r.scores.ai)}). Can AI systems access, read and correctly classify the business? This measures whether the site can be understood, not whether AI search engines mention it.`,
		{ size: 10, after: 3 },
	);
	await breakdownTable(flow, r.breakdown?.ai ?? null, r.scores.ai);
	flow.field('How AI summarises the site', r.ai.summary);
	flow.field('What an AI indexer reads', r.ai.indexerRead);
	if (r.ai.missingKeywords.length) {
		flow.field('Search terms not found in the reviewed text', r.ai.missingKeywords.join(', '));
	}
	if (r.ai.structureFixes.length) {
		flow.text('STRUCTURE FIXES FOR AI', { size: 7.5, style: 'bold', color: COLORS.muted, after: 0.6, keepLines: 3 });
		flow.bullets(r.ai.structureFixes);
	}
	if (!r.scoring.legacy) {
		flow.heading('AI Understanding issues', 3, 18);
		await issueSummaryTable(
			flow,
			r.issues.filter((i) => i.pillar === 'ai_understanding'),
			r.scores.ai < 100 && r.breakdown
				? 'No separate AI Understanding issues were recorded for this scan. The points lost, and how to earn them, are listed per criterion in the table above.'
				: 'No AI Understanding issues were recorded.',
		);
	}
}

async function technicalSection(flow: Flow, r: CanonicalReport) {
	flow.heading('4. Technical findings');
	const t = r.technical;
	if (!t.checks || t.checks.length === 0) {
		flow.text(
			`Detailed technical checks are not available for this scan${
				t.score !== null ? ` (technical readiness score at scan time: ${t.score}/100)` : ''
			}. Paid plans can run the live checks on the report page.`,
			{ size: 10, after: 3 },
		);
		return;
	}
	const counts: Record<Status, number> = { pass: 0, warn: 0, fail: 0, unknown: 0 };
	for (const c of t.checks) counts[c.status as Status] = (counts[c.status as Status] ?? 0) + 1;
	const source =
		t.source === 'live'
			? `Checked live on ${fmtDate(t.checkedAt ?? new Date().toISOString())}, not at scan time.`
			: `Checked at scan time (${fmtDate(t.checkedAt ?? r.scannedAt)}).`;
	flow.text(
		`${t.score !== null ? `Technical readiness: ${t.score}/100. ` : ''}${counts.pass} passed, ${counts.warn} warnings, ${counts.fail} failed${
			counts.unknown ? `, ${counts.unknown} could not be checked` : ''
		}. ${source}`,
		{ size: 10, after: 3 },
	);
	const checks = [...t.checks].sort(
		(a, b) => STATUS_ORDER.indexOf(a.status as Status) - STATUS_ORDER.indexOf(b.status as Status),
	);
	await table(flow, {
		head: [['Check', 'Group', 'Status', 'Detail']],
		body: checks.map((c) => [
			pdfText(c.label),
			pdfText(c.group),
			STATUS_LABEL[c.status as Status] ?? 'Could not check',
			pdfText(c.detail),
		]),
		columnStyles: {
			0: { cellWidth: 44, fontStyle: 'bold' },
			1: { cellWidth: 26 },
			2: { cellWidth: 17 },
		},
		didParseCell: (d) => {
			if (d.section === 'body' && d.column.index === 2) {
				const status = checks[d.row.index]?.status as Status | undefined;
				if (status) {
					d.cell.styles.textColor = STATUS_RGB[status] ?? COLORS.muted;
					d.cell.styles.fontStyle = 'bold';
				}
			}
		},
	});
}

function issueBlock(flow: Flow, issue: ReportIssue, n: number) {
	const titleLines = flow.measure(`${n}. ${issue.title}`, 11, CONTENT_WIDTH, 'bold');
	// Keep the title, the tag line and the first lines of the body together.
	flow.ensure(titleLines.length * lineHeight(11) + 6 + 3 * lineHeight(9.5));
	flow.text(`${n}. ${issue.title}`, { size: 11, style: 'bold', after: 1, keepLines: 99 });

	// Tag line: severity pill, then the rest as wrapped text (never overlaps).
	let x = PAGE.left;
	if (issue.severity) {
		x += pill(flow, x, flow.y, SEVERITY_LABEL[issue.severity], SEVERITY_RGB[issue.severity]) + 2;
	}
	if (issue.done) x += pill(flow, x, flow.y, 'Marked done', [21, 128, 61]) + 2;
	const tags = [
		issue.category ? CATEGORY_LABEL[issue.category] : issue.source === 'legacy' ? 'Not categorised (older scan)' : null,
		issue.pillar ? PILLAR_LABEL[issue.pillar] : null,
		issue.impact ? `Impact: ${issue.impact}` : null,
		issue.effort ? `Effort: ${issue.effort}` : null,
	]
		.filter(Boolean)
		.join('  |  ');
	if (tags) {
		flow.text(tags, { size: 8, color: COLORS.muted, indent: x - PAGE.left, after: 1.5, keepLines: 99 });
	} else if (x > PAGE.left) {
		flow.y += 6.5;
	}

	const ev = issue.evidence;
	if (ev) {
		const label =
			ev.kind === 'page_text'
				? `Evidence (${EVIDENCE_KIND_LABEL.page_text}; the finding is an AI judgement)`
				: `Evidence (${EVIDENCE_KIND_LABEL[ev.kind]})`;
		const parts = [ev.quote ? `"${ev.quote}"` : null, ev.element ? `(${ev.element})` : null].filter(Boolean).join(' ');
		if (parts) flow.labelled(label, parts, { indent: 4, size: 9, style: 'italic', color: COLORS.chocoSoft });
		else flow.text(EVIDENCE_KIND_LABEL[ev.kind], { size: 8, color: COLORS.muted, indent: 4, after: 1.5 });
	}
	if (issue.visualClaim) {
		flow.text('Caution: this finding is about how the page looks, which a text-only scan cannot see. Check it yourself.', {
			size: 8,
			color: COLORS.muted,
			indent: 4,
			after: 1.5,
		});
	}
	if (issue.done) {
		flow.text('Marked done by you. Not yet verified: a new scan will show whether the change is picked up.', {
			size: 8,
			color: COLORS.muted,
			indent: 4,
			after: 1.5,
		});
	}
	if (issue.explanation.trim()) flow.labelled('Why it matters', issue.explanation, { indent: 4 });
	if (issue.fix.trim()) flow.labelled('How to fix', issue.fix, { indent: 4, labelColor: [21, 101, 52] });
	flow.y += 3;
}

async function recommendationsSection(flow: Flow, r: CanonicalReport) {
	flow.heading('5. Prioritised recommendations and action checklist');
	flow.heading('5.1 Issues, in priority order', 2, 50);
	if (r.issues.length === 0) {
		flow.text('No issues were recorded for this scan.', { size: 10, after: 3 });
	} else {
		if (r.scoring.legacy) {
			flow.text('Older scan: issues are listed in the order the scan gave them; severity and category were not recorded.', {
				size: 8.5,
				color: COLORS.muted,
				after: 3,
			});
		}
		r.issues.forEach((issue, i) => issueBlock(flow, issue, i + 1));
	}

	if (r.actionPlan.length) {
		flow.heading('5.2 Action plan', 2, 35);
		r.actionPlan.forEach((step, i) => {
			const lines = flow.measure(`${i + 1}. ${step.title}`, 10.5, CONTENT_WIDTH, 'bold');
			flow.ensure(lines.length * lineHeight(10.5) + 2 * lineHeight(9.5) + 4);
			flow.text(`${i + 1}. ${step.title}`, { size: 10.5, style: 'bold', after: 0.6, keepLines: 99 });
			flow.text(
				`Impact: ${step.impact}  |  Effort: ${step.effort}${step.done ? '  |  Marked done by you (related issue ticked; not yet verified)' : ''}`,
				{ size: 8, color: COLORS.muted, indent: 4, after: 1 },
			);
			flow.text(step.details, { size: 9.5, indent: 4, after: 3 });
		});
	}

	// Heading, progress bar, table head and the first rows stay together.
	flow.heading('5.3 Action checklist', 2, 48);
	if (r.checklist.length === 0) {
		flow.text('No checklist items for this scan.', { size: 10, after: 3 });
		return;
	}
	const done = r.checklist.filter((c) => c.checked).length;
	const pct = Math.round((done / r.checklist.length) * 100);
	flow.ensure(14);
	flow.doc.setFillColor(...COLORS.creamDark);
	flow.doc.roundedRect(PAGE.left, flow.y, CONTENT_WIDTH, 3.5, 1.5, 1.5, 'F');
	if (done > 0) {
		flow.doc.setFillColor(21, 128, 61);
		flow.doc.roundedRect(PAGE.left, flow.y, Math.max(3, CONTENT_WIDTH * (done / r.checklist.length)), 3.5, 1.5, 1.5, 'F');
	}
	flow.y += 6;
	flow.text(`${done} of ${r.checklist.length} marked done by you (${pct}%). Ticks are yours; a new scan verifies the fix.`, {
		size: 9,
		color: COLORS.muted,
		after: 2,
	});
	const items = r.checklist;
	await table(flow, {
		head: [['', 'Action item', 'Status']],
		body: items.map((c) => ['', pdfText(c.label), c.checked ? 'Marked done' : 'Open']),
		columnStyles: {
			0: { cellWidth: 9 },
			2: { cellWidth: 18 },
		},
		onBodyCell: (d) => {
			if (d.column.index !== 0) return;
			const doc = flow.doc;
			const s = 3.4;
			const bx = d.cell.x + (d.cell.width - s) / 2;
			const by = d.cell.y + 1.8;
			doc.setDrawColor(...COLORS.choco);
			doc.setLineWidth(0.35);
			doc.rect(bx, by, s, s);
			if (items[d.row.index]?.checked) {
				doc.setDrawColor(21, 128, 61);
				doc.setLineWidth(0.6);
				doc.line(bx + 0.6, by + s * 0.55, bx + s * 0.42, by + s - 0.6);
				doc.line(bx + s * 0.42, by + s - 0.6, bx + s - 0.5, by + 0.6);
			}
		},
		didParseCell: (d) => {
			if (d.section === 'body' && d.column.index === 2) {
				const checked = items[d.row.index]?.checked;
				d.cell.styles.textColor = checked ? [21, 128, 61] : COLORS.muted;
				d.cell.styles.fontStyle = 'bold';
			}
		},
	});
}

function headersAndFooters(flow: Flow, r: CanonicalReport) {
	const doc = flow.doc;
	const total = doc.getNumberOfPages();
	for (let p = 1; p <= total; p++) {
		doc.setPage(p);
		doc.setFont('helvetica', 'normal');
		doc.setFontSize(7.5);
		doc.setTextColor(...COLORS.faint);
		if (p > 1) {
			doc.text(pdfText(`AriClear report - ${r.domain}`), PAGE.left, 12);
			doc.setDrawColor(...COLORS.line);
			doc.setLineWidth(0.2);
			doc.line(PAGE.left, 14, PAGE.width - PAGE.right, 14);
		}
		const y = PAGE.height - 9;
		doc.text(pdfText(`Scanned ${fmtDate(r.scannedAt)} - ${r.scoring.label}`), PAGE.left, y);
		const label = `Page ${p} of ${total}`;
		doc.text(label, PAGE.width - PAGE.right, y, { align: 'right' });
		flow.log.push({ page: p, x: PAGE.width - PAGE.right, y, text: label, size: 7.5, kind: 'text' });
	}
}

// ─── Public ─────────────────────────────────────────────────────────────────

export async function buildScanPdf(report: CanonicalReport, opts: PdfOptions = {}): Promise<BuiltPdf> {
	const { jsPDF } = await import('jspdf');
	const doc = new jsPDF({ unit: 'mm', format: 'a4' });
	doc.setProperties({
		title: pdfText(`AriClear report - ${report.domain}`),
		subject: 'Website Understanding Report',
		creator: 'AriClear',
	});
	const now = opts.now ?? new Date();
	const flow = new Flow(doc);

	cover(flow, report, now);
	await coverIssues(flow, report);
	noteBox(flow, 'AI Visibility: not measured', report.visibility.note);
	contents(flow);

	flow.newPage();
	executiveSummary(flow, report);
	await humanSection(flow, report);
	await aiSection(flow, report);
	await technicalSection(flow, report);
	await recommendationsSection(flow, report);

	headersAndFooters(flow, report);
	return { doc, layout: flow.log, pageCount: doc.getNumberOfPages() };
}

/** Build the PDF and save it (browser only). */
export async function downloadScanPdf(report: CanonicalReport): Promise<void> {
	const { doc } = await buildScanPdf(report);
	const day = report.scannedAt.slice(0, 10);
	const slug = report.domain.replace(/[^a-z0-9.-]+/gi, '-').slice(0, 60) || 'report';
	doc.save(`ariclear-report-${slug}-${day}.pdf`);
}
