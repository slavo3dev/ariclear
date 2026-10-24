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
	EVIDENCE_KINDS,
	type Confidence,
	type EvidenceKind,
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
import { copyWarnings, isVisualClaim, linkStepToIssue } from '@/lib/analysis/findingRules';
import type { CriterionCheck } from '@/lib/scoring/types';
import { SUB_FIX } from '@/lib/scoring/rubric';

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
		/** What backs the finding (since 2026-12-11; derived for older rows). */
		kind?: EvidenceKind;
	};
	source?: 'model' | 'check';
};

export type ActionStep = {
	title: string;
	impact: Level;
	effort: Level;
	details: string;
	/** The issue this step addresses (stored link, or matched by words); null if none. */
	issueId?: string | null;
	/** True when that issue is marked done by the user. */
	done?: boolean;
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
		/** confirmed = measured by a check; inferred = AI judgement (with or without a quote). */
		confidence: Confidence;
		/** The quote was found word for word on the fetched page. */
		verified: boolean;
		kind: EvidenceKind;
	} | null;
	explanation: string;
	fix: string;
	source: 'model' | 'check' | 'legacy';
	done: boolean;
	/**
	 * open, or marked_done: ticked by the user. A tick is the user's word; it
	 * is not verified until a new scan no longer finds the issue
	 * (lifecycle: docs/architecture/SCORING-ENGINE.md, "Issue lifecycle").
	 */
	status: 'open' | 'marked_done';
	/** The finding judges how the page looks, which a text-only scan cannot see. */
	visualClaim: boolean;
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
	/** Problems with the suggested copy found by lib/analysis/findingRules copyWarnings. */
	copyWarnings: string[];
	/** How the overall score is computed from the pillar scores (shown in the report). */
	scoreMath: { human: number; ai: number; mean: number; overall: number; formula: string };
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
			issueId: typeof s.issueId === 'string' ? s.issueId : null,
		}))
		.filter((s) => s.title)
		.slice(0, 15);
}

/**
 * Evidence, normalised (BUG-022). Only a measured check is "confirmed". A
 * model finding is an AI judgement even when its quote is verified: the
 * quote proves the words are on the page, not the conclusion. Older v2 rows
 * stored "confirmed" for verified model quotes; they are read as inferred.
 */
function evidenceOf(v: unknown, source: 'model' | 'check'): ReportIssue['evidence'] {
	const e = obj(v);
	if (!e) return null;
	const quote = text(e.quote, 600);
	const verified = e.verified === true;
	const kind: EvidenceKind =
		source === 'check'
			? 'measurement'
			: (EVIDENCE_KINDS as readonly string[]).includes(String(e.kind)) && e.kind !== 'visual' && e.kind !== 'measurement'
				? (e.kind as EvidenceKind)
				: quote && verified
					? 'page_text'
					: 'inference';
	return {
		quote,
		sourceUrl: text(e.sourceUrl, 2000),
		element: text(e.element, 200),
		confidence:
			source === 'check'
				? isConfidence(e.confidence) ? e.confidence : 'confirmed'
				: isConfidence(e.confidence) && e.confidence === 'unknown' ? 'unknown' : 'inferred',
		verified,
		kind,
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
		const source = legacy ? 'legacy' : i.source === 'check' ? 'check' : 'model';
		const explanation = String(i.whyItHurts ?? i.explanation ?? '');
		const done = checked.get(id) ?? false;
		out.push({
			id,
			title,
			pillar: !legacy && isPillar(i.pillar) ? i.pillar : null,
			category: !legacy && isCategory(i.category) ? i.category : null,
			severity: !legacy && isSeverity(i.severity) ? i.severity : null,
			impact: !legacy && isLevel(i.impact) ? i.impact : null,
			effort: !legacy && isLevel(i.effort) ? i.effort : null,
			evidence: legacy ? null : evidenceOf(i.evidence, source === 'check' ? 'check' : 'model'),
			explanation,
			fix: String(i.fix ?? ''),
			source,
			done,
			status: done ? 'marked_done' : 'open',
			visualClaim: source === 'model' && isVisualClaim(title, explanation),
		});
	});
	return out;
}

/** Link each plan step to its issue (stored link first) and mirror the done mark (BUG-024). */
function linkPlan(steps: ActionStep[], issues: ReportIssue[]): ActionStep[] {
	const byId = new Map(issues.map((i) => [i.id, i]));
	return steps.map((s) => {
		const id = s.issueId && byId.has(s.issueId) ? s.issueId : linkStepToIssue(s, issues);
		return { ...s, issueId: id, done: id ? (byId.get(id)?.done ?? false) : false };
	});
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
			human: (b.human as CriterionScore[]).map(withChecks),
			ai: (b.ai as CriterionScore[]).map(withChecks),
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

/**
 * Sub-checks of a measured criterion. Stored since 2026-12-11; for earlier
 * v2 scans they are read back from the evidence lines ("Sitemap: 3/3",
 * "llms.txt: could not check"), which list every sub-check.
 */
export function criterionChecks(c: Pick<CriterionScore, 'method' | 'evidence' | 'checks'>): CriterionCheck[] {
	if (c.method !== 'deterministic') return [];
	if (Array.isArray(c.checks)) return c.checks;
	const out: CriterionCheck[] = [];
	for (const line of c.evidence ?? []) {
		const m = /^(.*): (?:(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)|could not check)$/.exec(line);
		if (!m) continue;
		out.push(m[2] === undefined ? { label: m[1], points: 0, got: null } : { label: m[1], points: Number(m[3]), got: Number(m[2]) });
	}
	return out;
}

function withChecks(c: CriterionScore): CriterionScore {
	if (c.method !== 'deterministic' || Array.isArray(c.checks)) return c;
	const checks = criterionChecks(c);
	const lost = checks.filter((k) => k.got !== null && k.got < k.points);
	return {
		...c,
		checks,
		gap: c.gap ?? lost.map((k) => `${k.label}: ${k.got} of ${k.points}`).join('; '),
		fix:
			c.fix ??
			lost
				.map((k) => SUB_FIX[k.label] ?? '')
				.filter(Boolean)
				.join(' '),
	};
}

/** Overall = mean of the two rounded pillar scores, rounded half up (lib/score overallScore). */
export function scoreMath(human: number, ai: number, overall: number): CanonicalReport['scoreMath'] {
	const mean = (human + ai) / 2;
	return {
		human,
		ai,
		mean,
		overall,
		formula:
			mean === overall
				? `Overall = (Human ${human} + AI ${ai}) / 2 = ${overall}`
				: `Overall = (Human ${human} + AI ${ai}) / 2 = ${mean}, rounded to ${overall}`,
	};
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
	const overall = typeof row.overall_score === 'number' ? row.overall_score : overallScore(human, ai);
	const copy = {
		headline: text(row.suggested_headline, 300),
		subheadline: text(row.suggested_subheadline, 500),
		cta: text(row.suggested_cta, 100),
	};
	const technicalScore =
		typeof row.technical_score === 'number' ? row.technical_score : (analysis?.technical?.score ?? null);

	return {
		scanId: row.id ?? null,
		url: row.url,
		domain: row.domain,
		scannedAt: row.created_at,
		scoring: { version, legacy, label: scoringLabel(version) },
		scores: {
			overall,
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
		copy,
		copyWarnings: legacy ? [] : copyWarnings(copy),
		scoreMath: scoreMath(human, ai, overall),
		issues,
		actionPlan: legacy ? actionSteps(row.action_plan) : linkPlan(actionSteps(row.action_plan), issues),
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
