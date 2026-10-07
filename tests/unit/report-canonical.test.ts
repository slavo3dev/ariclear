// The canonical report model (lib/report/canonical): one builder for the
// report page, the PDF and Ari Agent; legacy scans are never given data
// they did not record.
import { describe, expect, it, vi } from 'vitest';
import {
	canonicalFromScanRow,
	issueCounts,
	scoringVersionOf,
	withLiveTechnical,
} from '@/lib/report/canonical';
import { legacyRow, v2Row } from '../fixtures/reports/rows';

// Live checks never touch the network in tests.
vi.mock('@/lib/analysis/technicalChecks', () => ({
	runTechnicalChecks: vi.fn(() => new Promise(() => {})),
}));
const { liveTechnicalFor } = await import('@/lib/report/liveTechnical');
const { runTechnicalChecks } = await import('@/lib/analysis/technicalChecks');

describe('canonicalFromScanRow: legacy (v1) scans', () => {
	const r = canonicalFromScanRow(legacyRow);

	it('is marked legacy with no breakdown or stored checks', () => {
		expect(r.scoring).toMatchObject({ version: 1, legacy: true });
		expect(r.breakdown).toBeNull();
		expect(r.technical).toMatchObject({ score: 79, checks: null, source: null });
		expect(r.review).toBeNull();
	});

	it('never guesses category, severity, pillar or evidence', () => {
		for (const i of r.issues) {
			expect(i).toMatchObject({ category: null, severity: null, pillar: null, evidence: null, source: 'legacy' });
		}
	});

	it('keeps the stored issue order and the saved checklist ticks', () => {
		expect(r.issues.map((i) => i.id)).toEqual(['issue-0', 'issue-1', 'issue-2', 'issue-3']);
		expect(r.checklist.map((c) => [c.id, c.checked])).toEqual([
			['issue-0', true],
			['issue-1', false],
			['issue-2', true],
			['issue-3', false],
		]);
		// Full titles, never cut.
		expect(r.checklist[0].label).toBe((legacyRow.issues as Array<{ issue: string }>)[0].issue);
	});

	it('counts issues as unrated and states AI Visibility is not measured', () => {
		expect(issueCounts(r)).toMatchObject({ total: 4, unrated: 4, critical: 0, done: 2 });
		expect(r.visibility.measured).toBe(false);
	});
});

describe('canonicalFromScanRow: rubric (v2) scans', () => {
	const r = canonicalFromScanRow(v2Row);

	it('carries the breakdown, stored checks and coverage', () => {
		expect(r.scoring).toMatchObject({ version: 2, legacy: false });
		expect(r.breakdown?.human).toHaveLength(6);
		expect(r.breakdown?.ai).toHaveLength(6);
		expect(r.technical).toMatchObject({ source: 'scan', checkedAt: v2Row.created_at });
		expect(r.technical.checks).toHaveLength(6);
	});

	it('orders issues by severity, then impact, then effort', () => {
		expect(r.issues.map((i) => i.id)).toEqual(['value_proposition:1', 'trust_credibility:1', 'tech:open-graph']);
	});

	it('builds one checklist item per issue, with saved ticks and unticked new items', () => {
		expect(r.checklist.map((c) => [c.id, c.checked])).toEqual([
			['value_proposition:1', true],
			['trust_credibility:1', false],
			['tech:open-graph', false],
		]);
	});

	it('keeps evidence confidence and verification as stored', () => {
		expect(r.issues[1].evidence).toMatchObject({ confidence: 'inferred', verified: false });
		expect(r.issues[0].evidence).toMatchObject({ confidence: 'confirmed', verified: true });
	});
});

describe('scoring version detection', () => {
	it('reads the column, else the analysis, else categorised issues, else legacy', () => {
		expect(scoringVersionOf({ scoring_version: 2 })).toBe(2);
		expect(scoringVersionOf({ analysis: { version: 2 } })).toBe(2);
		expect(scoringVersionOf({ issues: [{ id: 'a', issue: 'x', category: 'value_proposition' }] })).toBe(2);
		expect(scoringVersionOf({ issues: [{ id: 'a', issue: 'x' }] })).toBe(1);
		expect(scoringVersionOf({})).toBe(1);
	});
});

describe('withLiveTechnical', () => {
	it('attaches live checks labelled as live, keeping the scan-time score', () => {
		const r = withLiveTechnical(
			canonicalFromScanRow(legacyRow),
			{ score: 55, checks: [{ id: 'https', group: 'Crawlability', label: 'HTTPS', status: 'pass', impact: 'medium', detail: 'ok' }] },
			'2026-12-06T00:00:00.000Z',
		);
		expect(r.technical).toMatchObject({ score: 79, source: 'live', checkedAt: '2026-12-06T00:00:00.000Z' });
		expect(r.technical.checks).toHaveLength(1);
	});
});

describe('liveTechnicalFor', () => {
	it('gives up after the time limit instead of hanging the PDF download', async () => {
		await expect(liveTechnicalFor('https://slow.example/', 20)).resolves.toBeNull();
	});

	it('maps the live checks to stored checks', async () => {
		vi.mocked(runTechnicalChecks).mockResolvedValueOnce({
			url: 'https://ok.example/',
			finalUrl: 'https://ok.example/',
			score: 80,
			counts: { pass: 1, warn: 0, fail: 0 },
			checks: [{ id: 'https', group: 'Crawlability', label: 'HTTPS', status: 'pass', impact: 'medium', detail: 'ok' }],
		} as never);
		await expect(liveTechnicalFor('https://ok.example/', 1000)).resolves.toEqual({
			score: 80,
			checks: [{ id: 'https', group: 'Crawlability', label: 'HTTPS', status: 'pass', impact: 'medium', detail: 'ok' }],
		});
	});
});
