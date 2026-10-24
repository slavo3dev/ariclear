// The canonical report model (lib/report/canonical): one builder for the
// report page, the PDF and Ari Agent; legacy scans are never given data
// they did not record.
import { describe, expect, it, vi } from 'vitest';
import {
	canonicalFromScanRow,
	criterionChecks,
	issueCounts,
	scoreMath,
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

	it('separates the verified quote from the finding: a model finding is never "confirmed" (BUG-022)', () => {
		expect(r.issues[1].evidence).toMatchObject({ confidence: 'inferred', verified: false, kind: 'inference' });
		// Stored as confirmed by an older v2 scan; read as a quote found on the page, finding inferred.
		expect(r.issues[0].evidence).toMatchObject({ confidence: 'inferred', verified: true, kind: 'page_text' });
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

describe('score explanations (BUG-020, BUG-025)', () => {
	it('reads every sub-check of an older v2 row back from its evidence lines, including "could not check"', () => {
		expect(
			criterionChecks({
				method: 'deterministic',
				evidence: ['Sitemap: 3/3', 'Canonical URL: 0/2', 'Link-preview tags: 1/2', 'llms.txt: could not check', 'free text'],
			}),
		).toEqual([
			{ label: 'Sitemap', points: 3, got: 3 },
			{ label: 'Canonical URL', points: 2, got: 0 },
			{ label: 'Link-preview tags', points: 2, got: 1 },
			{ label: 'llms.txt', points: 0, got: null },
		]);
		expect(criterionChecks({ method: 'model', evidence: ['Sitemap: 3/3'] })).toEqual([]);
		const stored = [{ label: 'HTTPS', points: 2, got: 2 }];
		expect(criterionChecks({ method: 'deterministic', evidence: [], checks: stored })).toBe(stored);
	});

	it('explains lost measured points with a recommendation on older rows', () => {
		const row = {
			...v2Row,
			analysis: {
				...(v2Row.analysis as object),
				breakdown: {
					...(v2Row.analysis as { breakdown: object }).breakdown,
					ai: (v2Row.analysis as { breakdown: { ai: Array<{ id: string }> } }).breakdown.ai.map((c) =>
						c.id === 'structured_data'
							? { ...c, earned: 17, evidence: ['JSON-LD present: 6/6', 'Business type declared: 8/8', 'Business details (address, phone, hours): 0/3', 'All JSON-LD valid: 3/3'] }
							: c,
					),
				},
			},
		};
		const sd = canonicalFromScanRow(row).breakdown!.ai.find((c) => c.id === 'structured_data')!;
		expect(sd.checks).toHaveLength(4);
		expect(sd.gap).toBe('Business details (address, phone, hours): 0 of 3');
		expect(sd.fix).toMatch(/online-only business/);
	});

	it('documents the overall score: mean of the two pillar scores, half rounds up (Dec 11: 74 and 87 give 81)', () => {
		expect(scoreMath(74, 87, 81)).toMatchObject({
			mean: 80.5,
			overall: 81,
			formula: 'Overall = (Human 74 + AI 87) / 2 = 80.5, rounded to 81',
		});
		expect(scoreMath(70, 80, 75).formula).toBe('Overall = (Human 70 + AI 80) / 2 = 75');
		const r = canonicalFromScanRow(v2Row);
		expect(r.scoreMath.overall).toBe(r.scores.overall);
	});
});

describe('completion and evidence semantics (BUG-022, BUG-024)', () => {
	it('links action steps to issues and mirrors the user tick as "marked done", never as verified', () => {
		const ticked = {
			...v2Row,
			checklist: [
				...(v2Row.checklist as Array<{ id: string; label: string; checked: boolean }>),
				{ id: 'trust_credibility:1', label: 'Reviews are mentioned but not shown', checked: true },
			],
		};
		const r = canonicalFromScanRow(ticked);
		expect(r.actionPlan[0]).toMatchObject({ title: 'Show reviews in the hero', issueId: 'trust_credibility:1', done: true });
		const trust = r.issues.find((i) => i.id === 'trust_credibility:1')!;
		expect(trust).toMatchObject({ done: true, status: 'marked_done' });
		expect(canonicalFromScanRow(v2Row).actionPlan[0].done).toBe(false);
	});

	it('flags visual claims stored by older scans and labels measured checks as measurements', () => {
		const row = {
			...v2Row,
			issues: [
				...(v2Row.issues as object[]),
				{ id: 'm-cta', issue: 'Primary CTA is visually weak compared to other links.', whyItHurts: 'x', fix: 'y', pillar: 'human_understanding', category: 'conversion_cta', severity: 'medium', impact: 'medium', effort: 'low', evidence: { quote: 'Primary CTA is visually weak compared to other links.', sourceUrl: 'https://plumb.example/', element: 'Hero', confidence: 'confirmed', verified: true }, source: 'model' },
			],
		};
		const r = canonicalFromScanRow(row);
		const cta = r.issues.find((i) => i.id === 'm-cta')!;
		expect(cta.visualClaim).toBe(true);
		expect(cta.evidence).toMatchObject({ confidence: 'inferred', kind: 'page_text' });
		const og = r.issues.find((i) => i.id === 'tech:open-graph')!;
		expect(og.evidence).toMatchObject({ confidence: 'confirmed', kind: 'measurement' });
		expect(og.visualClaim).toBe(false);
	});

	it('flags generic suggested copy on v2 reports and never on legacy ones', () => {
		const r = canonicalFromScanRow({ ...v2Row, suggested_headline: "Unlock Your Website's Potential with AriClear" });
		expect(r.copyWarnings[0]).toMatch(/Generic wording/);
		expect(canonicalFromScanRow(legacyRow).copyWarnings).toEqual([]);
	});
});
