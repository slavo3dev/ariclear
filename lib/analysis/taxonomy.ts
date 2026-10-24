// lib/analysis/taxonomy.ts
// The validated issue taxonomy for website analysis (scoring version 2).
// Pure: safe in client and server code.
//
// Two kinds of categories:
//   * MODEL_CATEGORIES: semantic problems a model can judge from the page
//     text (clarity, messaging, trust, calls to action ...). The model must
//     pick one of these; anything else is rejected.
//   * CHECK_CATEGORIES: problems only a deterministic check can confirm
//     (structured data, crawler access, technical SEO, accessibility). They
//     come from lib/analysis/technicalChecks, never from a model, so a model
//     can never claim "no structured data" when the page has it.
// `performance` is reserved: nothing measures performance yet, so no issue
// is ever filed under it.

export const PILLARS = ['human_understanding', 'ai_understanding'] as const;
export type Pillar = (typeof PILLARS)[number];

export const PILLAR_LABEL: Record<Pillar, string> = {
	human_understanding: 'Human Understanding',
	ai_understanding: 'AI Understanding',
};

export const ISSUE_CATEGORIES = [
	'business_clarity',
	'messaging_positioning',
	'value_proposition',
	'content_consistency',
	'trust_credibility',
	'conversion_cta',
	'pricing_clarity',
	'user_experience',
	'accessibility',
	'technical_seo',
	'ai_crawler_access',
	'structured_data',
	'business_information',
	'performance',
] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<IssueCategory, string> = {
	business_clarity: 'Business clarity',
	messaging_positioning: 'Messaging and positioning',
	value_proposition: 'Value proposition',
	content_consistency: 'Content consistency',
	trust_credibility: 'Trust and credibility',
	conversion_cta: 'Conversion and calls to action',
	pricing_clarity: 'Pricing clarity',
	user_experience: 'User experience',
	accessibility: 'Accessibility',
	technical_seo: 'Technical SEO',
	ai_crawler_access: 'AI crawler accessibility',
	structured_data: 'Structured data',
	business_information: 'Business information',
	performance: 'Performance',
};

/** Categories a model may use. Judged from the page text. */
export const MODEL_CATEGORIES = [
	'business_clarity',
	'messaging_positioning',
	'value_proposition',
	'content_consistency',
	'trust_credibility',
	'conversion_cta',
	'pricing_clarity',
	'user_experience',
	'business_information',
] as const satisfies readonly IssueCategory[];
export type ModelCategory = (typeof MODEL_CATEGORIES)[number];

/** Categories only deterministic checks may use. */
export const CHECK_CATEGORIES = [
	'accessibility',
	'technical_seo',
	'ai_crawler_access',
	'structured_data',
	'performance',
] as const satisfies readonly IssueCategory[];

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const SEVERITY_LABEL: Record<Severity, string> = {
	critical: 'Critical',
	high: 'High',
	medium: 'Medium',
	low: 'Low',
};

export const LEVELS = ['high', 'medium', 'low'] as const;
export type Level = (typeof LEVELS)[number];

/**
 * How sure a finding is:
 *   confirmed: the evidence was found on the page (quote verified in code)
 *              or measured by a deterministic check;
 *   inferred:  a judgement or risk the page suggests, without a verified quote;
 *   unknown:   the information was not inspected (e.g. beyond the text that
 *              was reviewed). Never reported as "missing".
 */
export const CONFIDENCES = ['confirmed', 'inferred', 'unknown'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
	confirmed: 'Measured',
	inferred: 'AI judgement',
	unknown: 'Not inspected',
};

/**
 * What backs a finding (Phase 02.3 QA, BUG-022). Kept apart from confidence:
 *   page_text:   a quote verified word for word on the fetched page. It
 *                proves the words are there; the finding drawn from them is
 *                still an AI judgement.
 *   measurement: a deterministic check of the HTML, robots.txt, sitemap ...
 *   inference:   the model's judgement with no verified quote.
 *   visual:      a judgement about how the page looks. RESERVED: scans read
 *                text only, so no finding may claim visual evidence.
 */
export const EVIDENCE_KINDS = ['page_text', 'measurement', 'inference', 'visual'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const EVIDENCE_KIND_LABEL: Record<EvidenceKind, string> = {
	page_text: 'Quote found on the page',
	measurement: 'Measured by a check',
	inference: 'AI judgement, no quote',
	visual: 'Visual judgement',
};

export const isCategory = (v: unknown): v is IssueCategory =>
	typeof v === 'string' && (ISSUE_CATEGORIES as readonly string[]).includes(v);
export const isModelCategory = (v: unknown): v is ModelCategory =>
	typeof v === 'string' && (MODEL_CATEGORIES as readonly string[]).includes(v);
export const isSeverity = (v: unknown): v is Severity =>
	typeof v === 'string' && (SEVERITIES as readonly string[]).includes(v);
export const isLevel = (v: unknown): v is Level =>
	typeof v === 'string' && (LEVELS as readonly string[]).includes(v);
export const isPillar = (v: unknown): v is Pillar =>
	typeof v === 'string' && (PILLARS as readonly string[]).includes(v);
export const isConfidence = (v: unknown): v is Confidence =>
	typeof v === 'string' && (CONFIDENCES as readonly string[]).includes(v);

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const LEVEL_RANK: Record<Level, number> = { high: 0, medium: 1, low: 2 };

/**
 * Priority order for issues and recommendations: severity first, then
 * impact (high first), then effort (low first), then the original order.
 */
export function comparePriority(
	a: { severity: Severity | null; impact: Level | null; effort: Level | null },
	b: { severity: Severity | null; impact: Level | null; effort: Level | null },
): number {
	const s = (x: Severity | null) => (x ? SEVERITY_RANK[x] : 4);
	const i = (x: Level | null) => (x ? LEVEL_RANK[x] : 3);
	const e = (x: Level | null) => (x ? 2 - LEVEL_RANK[x] : 3);
	return s(a.severity) - s(b.severity) || i(a.impact) - i(b.impact) || e(a.effort) - e(b.effort);
}
