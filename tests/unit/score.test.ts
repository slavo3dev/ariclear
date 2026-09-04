import { describe, expect, it } from 'vitest';
import { clampScore, overallScore, scoreBadge, scoreBand, scoreText, SCORE_FAIR, SCORE_GOOD } from '@/lib/score';

describe('clampScore', () => {
	it('rounds and clamps to 0-100', () => {
		expect(clampScore(55.4)).toBe(55);
		expect(clampScore(-3)).toBe(0);
		expect(clampScore(140)).toBe(100);
	});
	it('turns non-numbers into 0', () => {
		expect(clampScore('80')).toBe(0);
		expect(clampScore(Number.NaN)).toBe(0);
		expect(clampScore(undefined)).toBe(0);
	});
});

describe('overallScore', () => {
	it('is the rounded mean of clarity and AI', () => {
		expect(overallScore(50, 61)).toBe(56); // 55.5 rounds up
		expect(overallScore(0, 0)).toBe(0);
		expect(overallScore(100, 100)).toBe(100);
	});
});

describe('score bands', () => {
	it('uses one set of thresholds everywhere', () => {
		expect(scoreBand(SCORE_GOOD)).toBe('good');
		expect(scoreBand(SCORE_GOOD - 1)).toBe('fair');
		expect(scoreBand(SCORE_FAIR)).toBe('fair');
		expect(scoreBand(SCORE_FAIR - 1)).toBe('poor');
		expect(scoreText(90)).toBe('text-green-700');
		expect(scoreBadge(10)).toEqual({ label: 'Needs work', classes: 'bg-red-100 text-red-700' });
	});
});
