// lib/scoring/types.ts
// Shapes of the versioned scoring engine (docs/architecture/SCORING-ENGINE.md).
// Pure: safe in client and server code.

import type { Pillar } from '@/lib/analysis/taxonomy';

/**
 * Scoring methodology versions.
 *   1: legacy. One model picked each 0-100 score freely (prompt-anchored).
 *      No breakdown was stored. Scans saved before scoring v2.
 *   2: rubric. Scores are computed in code from criteria: deterministic
 *      checks plus constrained model ratings with verified evidence.
 * Scores from different versions are not directly comparable.
 */
export const SCORING_VERSION = 2;
export const LEGACY_SCORING_VERSION = 1;

export const SCORING_LABEL: Record<number, string> = {
	1: 'Legacy scoring (v1)',
	2: 'Rubric scoring (v2)',
};

export type CriterionMethod = 'deterministic' | 'model';

/** One rubric line: points earned out of points available, and why. */
export type CriterionScore = {
	id: string;
	label: string;
	pillar: Pillar;
	earned: number;
	available: number;
	method: CriterionMethod;
	/** Model criteria: the 0-4 rating used (after evidence rules). */
	rating: number | null;
	/** Verified quotes (model criteria) or measured facts (deterministic). */
	evidence: string[];
	/** One-line reason shown to the user. */
	note: string;
};

export type ScoreBreakdown = {
	version: number;
	human: CriterionScore[];
	ai: CriterionScore[];
};

export const scoringLabel = (version: number) => SCORING_LABEL[version] ?? `Scoring v${version}`;

/** Scores can be compared directly only when they share a methodology. */
export const scoresComparable = (a: number, b: number) => a === b;
