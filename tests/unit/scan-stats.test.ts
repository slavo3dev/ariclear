// /history stats: the average never mixes scoring methods (Phase 02.3).
import { describe, expect, it } from 'vitest';
import { scanStats } from '@/lib/scans/stats';

const row = (over: Record<string, unknown>) => ({
	domain: 'a.com',
	url: 'https://a.com/',
	created_at: '2026-12-05T10:00:00Z',
	overall_score: 50,
	human_score: 50,
	ai_score: 50,
	issues: [],
	...over,
});
const NOW = new Date('2026-12-06T00:00:00Z');

describe('scanStats', () => {
	it('averages only current-method scans and says how many older ones were left out', () => {
		const s = scanStats(
			[row({ scoring_version: 2, overall_score: 70 }), row({ scoring_version: 2, overall_score: 80 }), row({ overall_score: 20 })],
			NOW,
		);
		expect(s.averageScore).toBe(75);
		expect(s.averageBasis).toEqual({ scoringVersion: 2, scans: 2, excludedOlderMethod: 1 });
		expect(s.totalScans).toBe(3);
	});

	it('has no average (null, not 0) when every scan is legacy', () => {
		const s = scanStats([row({ overall_score: 61 }), row({ overall_score: 58 })], NOW);
		expect(s.averageScore).toBeNull();
		expect(s.averageBasis.excludedOlderMethod).toBe(2);
	});

	it('counts domains, issues and recent scans as before', () => {
		const s = scanStats(
			[row({ issues: [1, 2] }), row({ domain: 'b.com', created_at: '2026-11-01T00:00:00Z', issues: [1] })],
			NOW,
		);
		expect(s).toMatchObject({ uniqueDomains: 2, totalIssues: 3, recentScans: 1 });
	});
});
