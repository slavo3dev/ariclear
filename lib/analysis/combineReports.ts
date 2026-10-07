// lib/analysis/combineReports.ts
// Pure helpers for the two-model scan (lib/analysis/runScan -> combinedReport).
// Since scoring v2 the final scores are computed by the rubric
// (lib/scoring/rubric) from BOTH reviewers' verified ratings, averaged per
// criterion. These helpers only measure how far the two reviews are apart,
// for logs and evals.

export type ReviewScores = { human: number; ai: number };

/** A gap this large on either score is logged so it can be looked at. */
export const DISAGREE_AT = 20;

/** Largest gap between the two reviews on either score. */
export function scoreGap(a: ReviewScores, b: ReviewScores): number {
	return Math.max(Math.abs(a.human - b.human), Math.abs(a.ai - b.ai));
}
