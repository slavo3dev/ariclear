// lib/score.ts
// One place for score maths and score colours, shared by the server (scan
// rows, cron, demo) and every page that shows a 0-100 score. Pure: safe in
// client and server code.
//
// Before Phase 01 each page had its own thresholds (70/40, 75/50, 70/45,
// 80/60), so the same score could be green on one page and red on another.

/** A 0-100 integer from anything (non-numbers become 0). */
export const clampScore = (n: unknown): number =>
	Math.min(100, Math.max(0, Math.round(typeof n === 'number' && Number.isFinite(n) ? n : 0)));

/** The overall score shown everywhere: the mean of clarity and AI-readability. */
export function overallScore(clarity: number, ai: number): number {
	return clampScore((clarity + ai) / 2);
}

/** Band thresholds (inclusive lower bounds). */
export const SCORE_GOOD = 70;
export const SCORE_FAIR = 45;

export type ScoreBand = 'good' | 'fair' | 'poor';

export function scoreBand(score: number): ScoreBand {
	if (score >= SCORE_GOOD) return 'good';
	if (score >= SCORE_FAIR) return 'fair';
	return 'poor';
}

/** Tailwind classes per band. Kept as full literals so Tailwind can see them. */
export const SCORE_TEXT: Record<ScoreBand, string> = {
	good: 'text-green-700',
	fair: 'text-amber-700',
	poor: 'text-red-700',
};

export const SCORE_BAR: Record<ScoreBand, string> = {
	good: 'bg-green-600',
	fair: 'bg-amber-500',
	poor: 'bg-red-600',
};

export const SCORE_BADGE: Record<ScoreBand, string> = {
	good: 'bg-green-100 text-green-700',
	fair: 'bg-amber-100 text-amber-700',
	poor: 'bg-red-100 text-red-700',
};

export const SCORE_CHIP: Record<ScoreBand, string> = {
	good: 'text-green-700 bg-green-50 ring-green-200',
	fair: 'text-amber-700 bg-amber-50 ring-amber-200',
	poor: 'text-red-700 bg-red-50 ring-red-200',
};

/** Raw colours for inline SVG (the homepage demo's score ring). */
export const SCORE_HEX: Record<ScoreBand, string> = {
	good: '#5a8a5a',
	fair: '#c8832a',
	poor: '#b84c4c',
};

export const SCORE_LABEL: Record<ScoreBand, string> = {
	good: 'Strong',
	fair: 'Average',
	poor: 'Needs work',
};

/** Shorthands for components: the class or label for a score's band. */
export const scoreText = (score: number) => SCORE_TEXT[scoreBand(score)];
export const scoreBar = (score: number) => SCORE_BAR[scoreBand(score)];
export const scoreBadge = (score: number) => ({
	label: SCORE_LABEL[scoreBand(score)],
	classes: SCORE_BADGE[scoreBand(score)],
});
export const scoreChip = (score: number) => SCORE_CHIP[scoreBand(score)];
export const scoreHex = (score: number) => SCORE_HEX[scoreBand(score)];
