// lib/report/canonical.ts
// THE canonical report data model. One saved `scans` row -> one
// CanonicalReport, used by every reader of a report:
//   * the report page (app/scan/[id]),
//   * the PDF (lib/report/pdf.ts, data from GET /api/scans/[id]/report),
//   * Ari Agent (lib/agent/services/scans.ts),
//   * history and comparisons.
// Pure: safe in client and server code.
//
// Backward compatibility: scans saved before scoring v2 ("legacy", v1) have
// no category, severity, evidence or breakdown. Those fields stay null here;
// nothing is guessed for old scans.

import {
	comparePriority,
	isCategory,
	isConfidence,
	isLevel,
	isPillar,
	isSeverity,
	type Confidence,
	type IssueCategory,
	type Level,
	type Pillar,
	type Severity,
} from '@/lib/analysis/taxonomy';
import type { CheckGroup, CheckImpact, CheckStatus } from '@/lib/analysis/technicalChecks';
import {
	LEGACY_SCORING_VERSION,
	scoringLabel,
	type CriterionScore,
	type ScoreBreakdown,
} from '@/lib/scoring/types';
import { overallScore } from '@/lib/score';

// ─── Stored shapes (what the `scans` row holds) ─────────────────────────────

/** A technical check as stored with a v2 scan (fix code included). */
export type StoredCheck = {
	id: string;
	group: CheckGroup;
	label: string;
	status: CheckStatus;
	impact: CheckImpact;
	detail: string;
	fix?: { label: string; language: string; code: string };
};

/** `scans.analysis` (jsonb), written with scoring v2. */
export type StoredAnalysis = {
	version: number;
	breakdown: ScoreBreakdown;
	technical: { score: number; checks: StoredCheck[] } | null;
	review: {
		/** Characters of visible text the model reviewed. */
		reviewedChars: number;
		/** Characters of visible text on the page. */
		totalChars: number;
		truncated: boolean;
	};
};

/** An issue as stored in `scans.issues` (v2 adds everything after `fix`). */
export type StoredIssue = {
	id: string;
	issue: string;
	whyItHurts?: string;
	fix?: string;
	pillar?: Pillar;
	category?: IssueCategory;
	severity?: Severity;
	impact?: Level;
	effort?: Level;
	evidence?: {
		quote: string | null;
		sourceUrl: string | null;
		element: string | null;
		confidence: Confidence;
		verified: boolean;
	};
	source?: 'model' | 'check';
};

export type ActionStep = {
	title: string;
	impact: Level;
	effort: Level;
	details: string;
};

/** The `scans` columns the canonical report reads. */
export type ScanRowLike = {
	id?: string | null;
	url: string;
	domain: string;
	created_at: string;
	overall_score?: number | null;
	human_score: number;
	ai_score: number;
	technical_score?: number | null;
	human_clarity_description?: string | null;
	human_value_prop?: string | null;
	human_audience?: string | null;
	human_confusions?: unknown;
	ai_comprehension?: string | null;
	ai_indexer_read?: string | null;
	ai_missing_keywords?: unknown;
	suggested_headline?: string | null;
	suggested_subheadline?: string | null;
	suggested_cta?: string | null;
	action_plan?: unknown;
	ai_prompt?: string | null;
	issues?: unknown;
	checklist?: unknown;
	suggestions?: unknown;
	/** Added by migration 20261205000000 (may be absent on older databases). */
	scoring_version?: number | null;
	analysis?: unknown;
};

// ─── Canonical shapes ───────────────────────────────────────────────────────

export type ReportIssue = {
	id: string;
	title: string;
	/** null on legacy scans (not recorded). */
	pillar: Pillar | null;
	category: IssueCategory | null;
	severity: Severity | null;
	impact: Level | null;
	effort: Level | null;
	evidence: {
		quote: string | null;
		sourceUrl: string | null;
		element: string | null;
		confidence: Confidence;
		verified: boolean;
	} | null;
	explanation: string;
	fix: string;
	source: 'model' | 'check' | 'legacy';
	done: boolean;
};

export type ReportChecklistItem = {
	id: string;
	label: string;
	checked: boolean;
	issueId: string;
};

export type CanonicalReport = {
	scanId: string | null;
	url: string;
	domain: string;
	scannedAt: string;
	scoring: { version: number; legacy: boolean; label: string };
	scores: { overall: number; human: number; ai: number; technical: number | null };
	/** Earned/available points per criterion. null on legacy scans. */
	breakdown: ScoreBreakdown | null;
	human: {
		firstImpression: string | null;
		valueProposition: string | null;
		audience: string | null;
		confusions: string[];
	};
	ai: {
		summary: string | null;
		indexerRead: string | null;
		missingKeywords: string[];
		/** Structure fixes for AI (v2: from failed checks; v1: model suggestions). */
		structureFixes: string[];
	};
	technical: {
		score: number | null;
		/** Checks stored with the scan (v2) or run live for the PDF; null if neither. */
		checks: StoredCheck[] | null;
		source: 'scan' | 'live' | null;
		checkedAt: string | null;
	};
	copy: { headline: string | null; subheadline: string | null; cta: string | null };
	/** Priority order (severity, impact, effort). Legacy scans keep their order. */
	issues: ReportIssue[];
	actionPlan: ActionStep[];
	checklist: ReportChecklistItem[];
	prompt: string | null;
	review: { reviewedChars: number; totalChars: number; truncated: boolean } | null;
	/** AI Visibility (pillar 3) is not built: never measured, never estimated. */
	visibility: { measured: false; note: string };
};

export const VISIBILITY_NOT_MEASURED =
	'AI Visibility (whether AI search engines mention or cite this business) is not measured yet. No visibility number is shown or estimated.';

// ─── Helpers ────────────────────────────────────────────────────────────────

const text = (v: unknown, max = 5000): string | null =>
	typeof v === 'string' && v.trim() ? v.slice(0, max) : null;

const strings = (v: unknown, max = 30): string[] =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, max) : [];

const obj = (v: unknown): Record<string, unknown> | null =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function actionSteps(v: unknown): ActionStep[] {
	if (!Array.isArray(v)) return [];
	return v
		.map(obj)
		.filter((s): s is Record<string, unknown> => s !== null)
		.map((s) => ({
			title: String(s.title ?? '').trim(),
			impact: isLevel(s.impact) ? s.impact : 'medium',
			effort: isLevel(s.effort) ? s.effort : 'medium',
			details: String(s.details ?? ''),
		}))
		.filter((s) => s.title)
		.slice(0, 15);
}

function evidenceOf(v: unknown): ReportIssue['evidence'] {
	const e = obj(v);
	if (!e) return null;
	return {
		quote: text(e.quote, 600),
		sourceUrl: text(e.sourceUrl, 2000),
		element: text(e.element, 200),
		confidence: isConfidence(e.confidence) ? e.confidence : 'inferred',
		verified: e.verified === true,
	};
}

function issuesOf(v: unknown, legacy: boolean, checked: Map<string, boolean>): ReportIssue[] {
	if (!Array.isArray(v)) return [];
	const out: ReportIssue[] = [];
	v.forEach((raw, idx) => {
		const i = obj(raw);
		if (!i) return;
		const title = String(i.issue ?? i.title ?? '').trim();
		if (!title) return;
		const id = typeof i.id === 'string' && i.id ? i.id : `issue-${idx}`;
		out.push({
			id,
			title,
			pillar: !legacy && isPillar(i.pillar) ? i.pillar : null,
			category: !legacy && isCategory(i.category) ? i.category : null,
			severity: !legacy && isSeverity(i.severity) ? i.severity : null,
			impact: !legacy && isLevel(i.impact) ? i.impact : null,
			effort: !legacy && isLevel(i.effort) ? i.effort : null,
			evidence: legacy ? null : evidenceOf(i.evidence),
			explanation: String(i.whyItHurts ?? i.explanation ?? ''),
			fix: String(i.fix ?? ''),
			source: legacy ? 'legacy' : i.source === 'check' ? 'check' : 'model',
			done: checked.get(id) ?? false,
		});
	});
	return out;
}

function checkedMap(v: unknown): Map<string, boolean> {
	const m = new Map<string, boolean>();
	if (!Array.isArray(v)) return m;
	for (const raw of v) {
		const c = obj(raw);
		if (c && typeof c.id === 'string') m.set(c.id, c.checked === true);
	}
	return m;
}

function storedAnalysis(v: unknown): StoredAnalysis | null {
	const a = obj(v);
	if (!a) return null;
	const b = obj(a.breakdown);
	if (!b || !Array.isArray(b.human) || !Array.isArray(b.ai)) return null;
	const t = obj(a.technical);
	const r = obj(a.review);
	return {
		version: typeof a.version === 'number' ? a.version : 2,
		breakdown: {
			version: typeof b.version === 'number' ? b.version : 2,
			human: b.human as CriterionScore[],
			ai: b.ai as CriterionScore[],
		},
		technical:
			t && typeof t.score === 'number' && Array.isArray(t.checks)
				? { score: t.score, checks: t.checks as StoredCheck[] }
				: null,
		review: {
			reviewedChars: typeof r?.reviewedChars === 'number' ? r.reviewedChars : 0,
			totalChars: typeof r?.totalChars === 'number' ? r.totalChars : 0,
			truncated: r?.truncated === true,
		},
	};
}

/**
 * The scoring version of a saved row. Rows from before migration
 * 20261205000000 have no column: a v2 row is still recognisable by its
 * analysis or its categorised issues; anything else is legacy (v1).
 */
export function scoringVersionOf(row: Pick<ScanRowLike, 'scoring_version' | 'analysis' | 'issues'>): number {
	if (typeof row.scoring_version === 'number' && row.scoring_version > 0) return row.scoring_version;
	const a = obj(row.analysis);
	if (a && typeof a.version === 'number') return a.version;
	if (Array.isArray(row.issues) && row.issues.some((i) => isCategory(obj(i)?.category))) return 2;
	return LEGACY_SCORING_VERSION;
}

// ─── Build ──────────────────────────────────────────────────────────────────

export function canonicalFromScanRow(row: ScanRowLike): CanonicalReport {
	const version = scoringVersionOf(row);
	const legacy = version === LEGACY_SCORING_VERSION;
	const analysis = legacy ? null : storedAnalysis(row.analysis);
	const checked = checkedMap(row.checklist);

	let issues = issuesOf(row.issues, legacy, checked);
	if (!legacy) {
		// Stable sort: equal priority keeps the stored order.
		issues = issues
			.map((issue, idx) => ({ issue, idx }))
			.sort((a, b) => comparePriority(a.issue, b.issue) || a.idx - b.idx)
			.map((x) => x.issue);
	}

	// Checklist: one item per issue, in issue order, with saved ticks.
	const checklist: ReportChecklistItem[] = issues.map((i) => ({
		id: i.id,
		label: i.title,
		checked: i.done,
		issueId: i.id,
	}));

	const human = typeof row.human_score === 'number' ? row.human_score : 0;
	const ai = typeof row.ai_score === 'number' ? row.ai_score : 0;
	const technicalScore =
		typeof row.technical_score === 'number' ? row.technical_score : (analysis?.technical?.score ?? null);

	return {
		scanId: row.id ?? null,
		url: row.url,
		domain: row.domain,
		scannedAt: row.created_at,
		scoring: { version, legacy, label: scoringLabel(version) },
		scores: {
			overall: typeof row.overall_score === 'number' ? row.overall_score : overallScore(human, ai),
			human,
			ai,
			technical: technicalScore,
		},
		breakdown: analysis?.breakdown ?? null,
		human: {
			firstImpression: text(row.human_clarity_description),
			valueProposition: text(row.human_value_prop),
			audience: text(row.human_audience),
			confusions: strings(row.human_confusions, 10),
		},
		ai: {
			summary: text(row.ai_comprehension),
			indexerRead: text(row.ai_indexer_read),
			missingKeywords: strings(row.ai_missing_keywords, 20),
			structureFixes: strings(row.suggestions, 15),
		},
		technical: {
			score: technicalScore,
			checks: analysis?.technical?.checks ?? null,
			source: analysis?.technical ? 'scan' : null,
			checkedAt: analysis?.technical ? row.created_at : null,
		},
		copy: {
			headline: text(row.suggested_headline, 300),
			subheadline: text(row.suggested_subheadline, 500),
			cta: text(row.suggested_cta, 100),
		},
		issues,
		actionPlan: actionSteps(row.action_plan),
		checklist,
		prompt: text(row.ai_prompt, 8000),
		review: analysis ? analysis.review : null,
		visibility: { measured: false, note: VISIBILITY_NOT_MEASURED },
	};
}

/** Attach live technical checks (e.g. for the PDF of a legacy scan). */
export function withLiveTechnical(
	report: CanonicalReport,
	live: { score: number; checks: StoredCheck[] },
	checkedAt: string,
): CanonicalReport {
	return {
		...report,
		technical: { score: report.technical.score ?? live.score, checks: live.checks, source: 'live', checkedAt },
	};
}

/** Counts used on the PDF cover and in summaries. */
export function issueCounts(report: CanonicalReport) {
	const by = (s: Severity) => report.issues.filter((i) => i.severity === s).length;
	return {
		total: report.issues.length,
		critical: by('critical'),
		high: by('high'),
		medium: by('medium'),
		low: by('low'),
		unrated: report.issues.filter((i) => i.severity === null).length,
		done: report.issues.filter((i) => i.done).length,
	};
}
