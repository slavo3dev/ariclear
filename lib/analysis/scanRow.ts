// lib/analysis/scanRow.ts
// SERVER ONLY. Scoring v2 assembly:
//   model assessment(s) (validated, size-capped)
//   + verified site evidence and deterministic checks
//   -> ScanAnalysis (scores computed in code, evidence-checked issues)
//   -> the row stored in `scans` (via record_scan).
//
// Rules enforced here, whatever the model says:
//   * scores come from lib/scoring/rubric, never from the model;
//   * a quote counts only if it is on the page (lib/analysis/evidenceCheck);
//     unverified quotes are removed and the finding becomes "inferred";
//   * "absence" findings are dropped when the model saw only part of the
//     page text (never report missing what was not inspected);
//   * model issues may only use the semantic categories; structured data,
//     crawler access, technical SEO and accessibility issues come from the
//     deterministic checks only;
//   * "missing keywords" that are on the page are removed.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { createHash } from 'node:crypto';
import { clampScore, overallScore } from '@/lib/score';
import {
	comparePriority,
	isLevel,
	isModelCategory,
	isPillar,
	isSeverity,
	type Level,
	type Pillar,
	type Severity,
} from '@/lib/analysis/taxonomy';
import { quoteOnPage, termOnPage, verifiedQuotes, type PageText } from '@/lib/analysis/evidenceCheck';
import type { SiteEvidence } from '@/lib/analysis/siteEvidence';
import { CHECK_CATEGORY, type TechnicalCheck, type TechnicalReport } from '@/lib/analysis/technicalChecks';
import {
	MODEL_CRITERIA,
	scorePage,
	type CriterionRating,
	type ModelCriterionId,
	type VerifiedRating,
} from '@/lib/scoring/rubric';
import { SCORING_VERSION, type ScoreBreakdown } from '@/lib/scoring/types';
import type { StoredAnalysis, StoredCheck, StoredIssue } from '@/lib/report/canonical';

// ─── Model output ───────────────────────────────────────────────────────────

export type ModelIssue = {
	title: string;
	pillar: Pillar;
	category: (typeof import('@/lib/analysis/taxonomy').MODEL_CATEGORIES)[number];
	kind: 'observation' | 'absence' | 'risk';
	severity: Severity;
	evidence: { quote: string; element: string };
	explanation: string;
	fix: string;
	impact: Level;
	effort: Level;
};

export type ActionStep = { title: string; impact: Level; effort: Level; details: string };

/** One reviewer's output (REPORT_SCHEMA in lib/analysis/reportPrompt). */
export type ModelAssessment = {
	human: {
		whatItSeemsLike: string;
		oneSentenceValueProp: string;
		bestGuessAudience: string;
		confusions: string[];
	};
	ai: { aiSummary: string; indexerRead: string; missingKeywords: string[] };
	criteria: Record<ModelCriterionId, CriterionRating>;
	issues: ModelIssue[];
	copy: { suggestedHeadline: string; suggestedSubheadline: string; suggestedCTA: string };
	plan: { nextSteps: ActionStep[] };
	prompts: { aiSeoPrompt: string };
};

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Shape check of a parsed model reply (before sanitising). */
export function isModelAssessment(obj: any): boolean {
	return (
		isObj(obj) &&
		isObj(obj.human) &&
		typeof obj.human.whatItSeemsLike === 'string' &&
		isObj(obj.ai) &&
		typeof obj.ai.aiSummary === 'string' &&
		isObj(obj.criteria) &&
		MODEL_CRITERIA.every((id) => isObj(obj.criteria[id]) && typeof obj.criteria[id].rating === 'number') &&
		Array.isArray(obj.issues) &&
		isObj(obj.copy) &&
		isObj(obj.plan) &&
		Array.isArray(obj.plan.nextSteps) &&
		isObj(obj.prompts)
	);
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
	Array.isArray(v)
		? v
				.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
				.slice(0, maxItems)
				.map((s) => s.trim().slice(0, maxLen))
		: [];
const lvl = (v: unknown): Level => (isLevel(v) ? v : 'medium');

/** A cleaned copy: enums enforced, sizes capped, unknown categories dropped. */
export function sanitizeAssessment(r: any): ModelAssessment {
	const criteria = Object.fromEntries(
		MODEL_CRITERIA.map((id) => {
			const c = isObj(r.criteria?.[id]) ? r.criteria[id] : {};
			const rating = typeof c.rating === 'number' && Number.isFinite(c.rating) ? c.rating : 0;
			return [
				id,
				{
					rating: Math.min(4, Math.max(0, Math.round(rating))),
					evidence: strList(c.evidence, 3, 300),
					reason: str(c.reason, 400),
				} satisfies CriterionRating,
			];
		}),
	) as Record<ModelCriterionId, CriterionRating>;

	const issues: ModelIssue[] = (Array.isArray(r.issues) ? r.issues : [])
		.filter(isObj)
		.filter((i: any) => isModelCategory(i.category))
		.slice(0, 10)
		.map((i: any) => ({
			title: str(i.title, 200),
			pillar: isPillar(i.pillar) ? i.pillar : 'human_understanding',
			category: i.category,
			kind: i.kind === 'absence' || i.kind === 'risk' ? i.kind : 'observation',
			severity: isSeverity(i.severity) ? i.severity : 'medium',
			evidence: {
				quote: str(i.evidence?.quote, 300),
				element: str(i.evidence?.element, 80),
			},
			explanation: str(i.explanation, 1000),
			fix: str(i.fix, 1500),
			impact: lvl(i.impact),
			effort: lvl(i.effort),
		}))
		.filter((i: ModelIssue) => i.title);

	const steps: ActionStep[] = (Array.isArray(r.plan?.nextSteps) ? r.plan.nextSteps : [])
		.filter(isObj)
		.slice(0, 10)
		.map((s: any) => ({
			title: str(s.title, 200),
			impact: lvl(s.impact),
			effort: lvl(s.effort),
			details: str(s.details, 1500),
		}))
		.filter((s: ActionStep) => s.title);

	return {
		human: {
			whatItSeemsLike: str(r.human?.whatItSeemsLike, 1000),
			oneSentenceValueProp: str(r.human?.oneSentenceValueProp, 500),
			bestGuessAudience: str(r.human?.bestGuessAudience, 500),
			confusions: strList(r.human?.confusions, 8, 500),
		},
		ai: {
			aiSummary: str(r.ai?.aiSummary, 1500),
			indexerRead: str(r.ai?.indexerRead, 1500),
			missingKeywords: strList(r.ai?.missingKeywords, 15, 100),
		},
		criteria,
		issues,
		copy: {
			suggestedHeadline: str(r.copy?.suggestedHeadline, 300),
			suggestedSubheadline: str(r.copy?.suggestedSubheadline, 500),
			suggestedCTA: str(r.copy?.suggestedCTA, 100),
		},
		plan: { nextSteps: steps },
		prompts: { aiSeoPrompt: str(r.prompts?.aiSeoPrompt, 8000) },
	};
}

// ─── Analysis ───────────────────────────────────────────────────────────────

/** How much of the page text the model reviewed. */
export type ReviewCoverage = { reviewedChars: number; totalChars: number; truncated: boolean };

export type ScanAnalysis = {
	scoringVersion: number;
	scores: { human: number; ai: number; overall: number; technical: number };
	breakdown: ScoreBreakdown;
	/** The text sections (from the single review or the merged report). */
	human: ModelAssessment['human'];
	ai: ModelAssessment['ai'];
	copy: ModelAssessment['copy'];
	plan: ModelAssessment['plan'];
	prompt: string;
	/** Priority order. */
	issues: StoredIssue[];
	/** Structure fixes for AI (from failed or partial checks). */
	structureFixes: string[];
	technical: TechnicalReport;
	review: ReviewCoverage & {
		/** Findings removed by the evidence rules, for transparency and evals. */
		removed: { unverifiedQuotes: number; absenceClaims: number; keywordsOnPage: number };
	};
};

const shortHash = (s: string) => createHash('sha256').update(s.toLowerCase()).digest('hex').slice(0, 8);

/** Verify a reviewer's criterion quotes. */
export function verifyRatings(a: ModelAssessment, page: PageText): Partial<Record<ModelCriterionId, VerifiedRating>> {
	return Object.fromEntries(
		MODEL_CRITERIA.map((id) => {
			const c = a.criteria[id];
			return [id, { ...c, verifiedEvidence: verifiedQuotes(c.evidence, page) }];
		}),
	);
}

/** Severity of a failed or partial check. */
function checkSeverity(c: TechnicalCheck): Severity {
	if (c.status === 'fail' && ['robots', 'noindex', 'raw-html-content'].includes(c.id)) return 'critical';
	if (c.status === 'fail') return c.impact === 'high' ? 'high' : c.impact === 'medium' ? 'medium' : 'low';
	return c.impact === 'high' ? 'medium' : 'low';
}

const CHECK_EFFORT: Record<string, Level> = {
	'raw-html-content': 'high',
	'json-ld': 'medium',
	'json-ld-valid': 'low',
	'img-alt': 'medium',
};

function checkIssues(t: TechnicalReport, e: SiteEvidence): StoredIssue[] {
	return t.checks
		.filter((c) => c.status === 'fail' || c.status === 'warn')
		.map((c) => {
			const category = CHECK_CATEGORY[c.id] ?? 'technical_seo';
			const source =
				c.id === 'robots'
					? `${e.origin}/robots.txt`
					: c.id === 'llms-txt'
						? `${e.origin}/llms.txt`
						: c.id === 'sitemap'
							? `${e.origin}/sitemap.xml`
							: e.finalUrl;
			return {
				id: `check-${c.id}`,
				issue: c.label,
				whyItHurts: c.detail,
				fix: c.fix ? `${c.fix.label}:\n${c.fix.code}`.slice(0, 1500) : '',
				pillar: category === 'accessibility' ? 'human_understanding' : 'ai_understanding',
				category,
				severity: checkSeverity(c),
				impact: c.impact,
				effort: CHECK_EFFORT[c.id] ?? 'low',
				evidence: {
					quote: null,
					sourceUrl: source,
					element: c.group,
					confidence: 'confirmed',
					verified: true,
				},
				source: 'check',
			} satisfies StoredIssue;
		});
}

/**
 * Model issues after the evidence rules. Returns the kept issues and how many
 * findings were removed.
 */
function modelIssues(
	issues: ModelIssue[],
	page: PageText,
	coverage: ReviewCoverage,
	finalUrl: string,
): { kept: StoredIssue[]; unverifiedQuotes: number; absenceClaims: number } {
	let unverifiedQuotes = 0;
	let absenceClaims = 0;
	const kept: StoredIssue[] = [];
	for (const i of issues) {
		if (i.kind === 'absence' && coverage.truncated) {
			absenceClaims++;
			continue;
		}
		const quote = i.evidence.quote;
		const verified = quote ? quoteOnPage(quote, page) : false;
		if (quote && !verified) unverifiedQuotes++;
		kept.push({
			id: `m-${i.category}-${shortHash(i.title)}`,
			issue: i.title,
			whyItHurts: i.explanation,
			fix: i.fix,
			pillar: i.pillar,
			category: i.category,
			severity: i.severity,
			impact: i.impact,
			effort: i.effort,
			evidence: {
				quote: verified ? quote : null,
				sourceUrl: finalUrl,
				element: i.evidence.element || null,
				// Only a quote found on the page confirms a finding. Absences
				// (over the full text) and risks are the model's judgement.
				confidence: verified && i.kind === 'observation' ? 'confirmed' : 'inferred',
				verified,
			},
			source: 'model',
		});
	}
	return { kept, unverifiedQuotes, absenceClaims };
}

function uniqueIds(issues: StoredIssue[]): StoredIssue[] {
	const seen = new Map<string, number>();
	return issues.map((i) => {
		const n = seen.get(i.id) ?? 0;
		seen.set(i.id, n + 1);
		return n === 0 ? i : { ...i, id: `${i.id}-${n + 1}` };
	});
}

/** Most important first: severity, impact, effort; stable otherwise. */
function prioritise(issues: StoredIssue[]): StoredIssue[] {
	const key = (i: StoredIssue) => ({ severity: i.severity ?? null, impact: i.impact ?? null, effort: i.effort ?? null });
	return issues
		.map((issue, idx) => ({ issue, idx }))
		.sort((a, b) => comparePriority(key(a.issue), key(b.issue)) || a.idx - b.idx)
		.map((x) => x.issue);
}

export const MAX_ISSUES = 15;

/**
 * Build the v2 analysis.
 *   text:     the report whose text the user sees (single review or merged)
 *   reviews:  every independent review (1, or 2 for two-model scans); their
 *             verified ratings are averaged per criterion in the rubric.
 */
export function buildAnalysis(input: {
	text: ModelAssessment;
	reviews: ModelAssessment[];
	evidence: SiteEvidence;
	technical: TechnicalReport;
	page: PageText;
	coverage: ReviewCoverage;
}): ScanAnalysis {
	const { text, reviews, evidence, technical, page, coverage } = input;
	const scored = scorePage(
		evidence,
		reviews.map((r) => verifyRatings(r, page)),
	);

	const m = modelIssues(text.issues, page, coverage, evidence.finalUrl);
	const issues = uniqueIds(prioritise([...m.kept, ...checkIssues(technical, evidence)])).slice(0, MAX_ISSUES);

	const keywords = text.ai.missingKeywords.filter((k) => !termOnPage(k, page));

	const structureFixes = technical.checks
		.filter((c) => (c.status === 'fail' || c.status === 'warn') && CHECK_CATEGORY[c.id] !== 'accessibility')
		.map((c) => `${c.label}: ${c.detail}`.slice(0, 500))
		.slice(0, 8);

	return {
		scoringVersion: SCORING_VERSION,
		scores: {
			human: scored.human,
			ai: scored.ai,
			overall: overallScore(scored.human, scored.ai),
			technical: clampScore(technical.score),
		},
		breakdown: scored.breakdown,
		human: text.human,
		ai: { ...text.ai, missingKeywords: keywords },
		copy: text.copy,
		plan: text.plan,
		prompt: text.prompts.aiSeoPrompt,
		issues,
		structureFixes,
		technical,
		review: {
			...coverage,
			removed: {
				unverifiedQuotes: m.unverifiedQuotes,
				absenceClaims: m.absenceClaims,
				keywordsOnPage: text.ai.missingKeywords.length - keywords.length,
			},
		},
	};
}

const storedCheck = (c: TechnicalCheck): StoredCheck => ({
	id: c.id,
	group: c.group,
	label: c.label,
	status: c.status,
	impact: c.impact,
	detail: c.detail.slice(0, 600),
	...(c.fix ? { fix: { label: c.fix.label, language: c.fix.language, code: c.fix.code.slice(0, 2000) } } : {}),
});

/** The `scans` columns for an analysis (user_id/domain/url added in SQL). */
export function scanRowFromAnalysis(a: ScanAnalysis): Record<string, unknown> {
	const analysis: StoredAnalysis = {
		version: a.scoringVersion,
		breakdown: a.breakdown,
		technical: { score: a.scores.technical, checks: a.technical.checks.map(storedCheck) },
		review: { reviewedChars: a.review.reviewedChars, totalChars: a.review.totalChars, truncated: a.review.truncated },
	};
	return {
		overall_score: a.scores.overall,
		human_score: a.scores.human,
		ai_score: a.scores.ai,
		technical_score: a.scores.technical,
		human_clarity_description: a.human.whatItSeemsLike || null,
		human_value_prop: a.human.oneSentenceValueProp || null,
		human_audience: a.human.bestGuessAudience || null,
		human_confusions: a.human.confusions,
		ai_comprehension: a.ai.aiSummary || null,
		ai_indexer_read: a.ai.indexerRead || null,
		ai_missing_keywords: a.ai.missingKeywords,
		suggested_headline: a.copy.suggestedHeadline || null,
		suggested_subheadline: a.copy.suggestedSubheadline || null,
		suggested_cta: a.copy.suggestedCTA || null,
		action_plan: a.plan.nextSteps,
		ai_prompt: a.prompt || null,
		issues: a.issues,
		checklist: a.issues.map((i) => ({ id: i.id, label: i.issue, checked: false })),
		suggestions: a.structureFixes,
		// Stored by record_scan once migration 20261205000000 is applied;
		// ignored (not an error) before that.
		scoring_version: a.scoringVersion,
		analysis,
	};
}
