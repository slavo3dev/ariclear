// Scoring v2: evidence, deterministic checks, rubric maths, quote
// verification, the analysis rules and score-version compatibility.
// Offline: fixtures are read from tests/fixtures/sites, side files are given.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evidenceFromHtml, type SiteEvidence, type Tri } from '@/lib/analysis/siteEvidence';
import { checksFromEvidence, technicalReportFromEvidence, technicalScore } from '@/lib/analysis/technicalChecks';
import { normalizeForMatch, pageText, quoteOnPage, termOnPage, verifiedQuotes } from '@/lib/analysis/evidenceCheck';
import {
	deterministicCriteria,
	MODEL_CRITERIA,
	RUBRIC,
	scoreModelCriterion,
	scorePage,
	type ModelCriterionId,
	type VerifiedRating,
} from '@/lib/scoring/rubric';
import { buildAnalysis, sanitizeAssessment, scanRowFromAnalysis, SUB_CHECK, type ModelAssessment } from '@/lib/analysis/scanRow';
import { MODEL_CATEGORIES } from '@/lib/analysis/taxonomy';
import { canonicalFromScanRow, scoringVersionOf } from '@/lib/report/canonical';
import { scoresComparable, SCORING_VERSION } from '@/lib/scoring/types';
import { buildDigest } from '@/lib/email/digest';
import { INSTRUCTIONS, REPORT_SCHEMA } from '@/lib/analysis/reportPrompt';

const dir = path.join(process.cwd(), 'tests', 'fixtures', 'sites');
const labels = JSON.parse(readFileSync(path.join(dir, 'labels.json'), 'utf8')) as {
	sites: Array<{ file: string; url: string; side: { robots: Tri; sitemap: Tri; llms: Tri } }>;
};

function fixture(name: string, side?: Partial<{ robots: Tri; sitemap: Tri; llms: Tri }>) {
	const s = labels.sites.find((x) => x.file === `${name}.html`)!;
	const html = readFileSync(path.join(dir, s.file), 'utf8');
	const sides = { ...s.side, ...side };
	const evidence: SiteEvidence = {
		...evidenceFromHtml(html, { requestedUrl: s.url, finalUrl: s.url }),
		robots: { status: sides.robots, blockedAnswerBots: [], blockedTrainingBots: [], allBlocked: false, sitemaps: [] },
		sitemap: { status: sides.sitemap, source: sides.sitemap === 'yes' ? 'sitemap.xml' : null },
		llmsTxt: { status: sides.llms },
	};
	return { html, evidence, url: s.url };
}

const total = (cs: Array<{ earned: number }>) => cs.reduce((a, c) => a + c.earned, 0);

describe('site evidence', () => {
	it('reads JSON-LD (types, business details) before scripts are stripped', () => {
		const { evidence } = fixture('strong-plumber');
		expect(evidence.jsonLd.blocks).toBe(2);
		expect(evidence.jsonLd.types).toEqual(expect.arrayContaining(['Plumber', 'PostalAddress', 'LocalBusiness']));
		expect(evidence.jsonLd.businessType).toBe(true);
		expect(evidence.jsonLd).toMatchObject({ hasAddress: true, hasPhone: true, hasOpeningHours: true, parseErrors: 0 });
		expect(evidence).toMatchObject({ lang: 'en', viewport: true, noindex: false, https: true });
		expect(evidence.canonical).toBe('https://riverbend-plumbing.example/');
		expect(evidence.h1s).toHaveLength(1);
		expect(evidence.links.tel).toBe(true);
	});

	it('finds @graph types and counts images without alt (alt="" is fine)', () => {
		expect(fixture('strong-saas').evidence.jsonLd.types).toEqual(
			expect.arrayContaining(['Organization', 'SoftwareApplication']),
		);
		const weak = fixture('weak-agency').evidence;
		expect(weak.h1s).toHaveLength(2);
		expect(weak.images).toEqual({ total: 3, missingAlt: 3 });
		const e = evidenceFromHtml('<html><body><img src=a alt=""><img src=b alt="Team"><p>x</p></body></html>', {
			requestedUrl: 'https://a.example/',
			finalUrl: 'https://a.example/',
		});
		expect(e.images).toEqual({ total: 2, missingAlt: 0 });
	});

	it('detects noindex and invalid JSON-LD', () => {
		const e = evidenceFromHtml(
			'<html><head><meta name="robots" content="noindex, follow"><script type="application/ld+json">{bad</script></head><body>x</body></html>',
			{ requestedUrl: 'http://a.example/', finalUrl: 'http://a.example/' },
		);
		expect(e.noindex).toBe(true);
		expect(e.https).toBe(false);
		expect(e.jsonLd).toMatchObject({ blocks: 1, parseErrors: 1, types: [] });
	});
});

describe('technical checks', () => {
	it('never reports an unchecked side file as missing', () => {
		const { evidence } = fixture('strong-plumber', { robots: 'unknown', sitemap: 'unknown', llms: 'unknown' });
		const checks = checksFromEvidence(evidence);
		for (const id of ['robots', 'sitemap', 'llms-txt']) {
			const c = checks.find((x) => x.id === id)!;
			expect(c.status).toBe('unknown');
			expect(c.detail).toMatch(/could not/i);
			expect(c.fix).toBeUndefined();
		}
		const report = technicalReportFromEvidence('https://x.example/', evidence);
		expect(report.counts.unknown).toBe(3);
		// Unknown checks do not count toward the score.
		const known = technicalScore(checks.filter((c) => c.status !== 'unknown'));
		expect(report.score).toBe(known);
	});

	it('puts accessibility checks in their own group and flags noindex', () => {
		const checks = checksFromEvidence(fixture('weak-agency').evidence);
		const groups = Object.fromEntries(checks.map((c) => [c.id, c.group]));
		expect(groups).toMatchObject({ lang: 'Accessibility', viewport: 'Accessibility', 'img-alt': 'Accessibility' });
		expect(checks.find((c) => c.id === 'img-alt')!.status).toBe('fail');
		expect(checks.find((c) => c.id === 'json-ld')!.status).toBe('fail');
		expect(checks.find((c) => c.id === 'h1')!.status).toBe('fail');
	});
});

describe('rubric', () => {
	it('splits each pillar into 100 points', () => {
		const sum = (p: string) => RUBRIC.filter((c) => c.pillar === p).reduce((a, c) => a + c.points, 0);
		expect(sum('human_understanding')).toBe(100);
		expect(sum('ai_understanding')).toBe(100);
		expect(MODEL_CRITERIA).toHaveLength(8);
		for (const c of RUBRIC.filter((x) => x.method === 'model')) expect(c.levels).toHaveLength(5);
	});

	it('converts a 0-4 rating to points and caps unsupported strong ratings at 2', () => {
		const r = (rating: number, verified: string[]): VerifiedRating => ({ rating, evidence: verified, reason: '', verifiedEvidence: verified });
		expect(scoreModelCriterion('business_clarity', [r(4, ['quote'])]).earned).toBe(25);
		expect(scoreModelCriterion('business_clarity', [r(3, ['quote'])]).earned).toBe(18.8);
		const capped = scoreModelCriterion('business_clarity', [r(4, [])]);
		expect(capped.earned).toBe(12.5);
		expect(capped.rating).toBe(2);
		expect(capped.note).toMatch(/capped/);
		// Two reviewers: mean of the (capped) ratings.
		expect(scoreModelCriterion('trust_credibility', [r(4, ['q']), r(2, [])]).earned).toBe(11.3);
		expect(scoreModelCriterion('trust_credibility', []).earned).toBe(0);
	});

	it('computes the deterministic AI criteria from evidence', () => {
		const strong = deterministicCriteria(fixture('strong-plumber').evidence);
		const weak = deterministicCriteria(fixture('weak-agency').evidence);
		expect(total(strong)).toBeGreaterThan(55); // of 60
		expect(total(weak)).toBeLessThan(25);
		const sd = weak.find((c) => c.id === 'structured_data')!;
		expect(sd.earned).toBe(0);
		expect(sd.evidence).toContain('JSON-LD present: 0/6');
	});

	it('scales a criterion over what could be checked', () => {
		const known = deterministicCriteria(fixture('strong-plumber').evidence);
		const unknown = deterministicCriteria(fixture('strong-plumber', { robots: 'unknown', sitemap: 'unknown' }).evidence);
		const ca = unknown.find((c) => c.id === 'content_accessibility')!;
		expect(ca.note).toMatch(/Not checked.*AI answer bots allowed/);
		expect(ca.earned).toBe(known.find((c) => c.id === 'content_accessibility')!.earned);
	});

	it('is deterministic: the same ratings always give the same scores', () => {
		const { evidence } = fixture('average-consultancy');
		const ratings = Object.fromEntries(
			MODEL_CRITERIA.map((id) => [id, { rating: 2, evidence: [], reason: '', verifiedEvidence: [] }]),
		) as unknown as Record<ModelCriterionId, VerifiedRating>;
		const a = scorePage(evidence, [ratings]);
		const b = scorePage(evidence, [ratings]);
		expect(a).toEqual(b);
		expect(a.breakdown.version).toBe(SCORING_VERSION);
		expect(a.human).toBe(50); // every model criterion at 2 of 4
	});
});

describe('evidence verification', () => {
	const page = pageText(['Get paid on time, without chasing clients', 'Tallyhook is invoicing software for freelance designers.']);
	it('matches exact quotes across case, curly quotes and whitespace', () => {
		expect(quoteOnPage('“Get paid on time, without   chasing clients.”', page)).toBe(true);
		expect(quoteOnPage('invoicing software for freelance designers', page)).toBe(true);
		expect(quoteOnPage('Get paid … freelance designers', page)).toBe(true);
	});
	it('rejects invented, reordered and trivially short quotes', () => {
		expect(quoteOnPage('the best invoicing app in the world', page)).toBe(false);
		expect(quoteOnPage('freelance designers … Get paid', page)).toBe(false);
		expect(quoteOnPage('on', page)).toBe(false);
		expect(verifiedQuotes(['made up', 'Tallyhook is invoicing software'], page)).toEqual(['Tallyhook is invoicing software']);
	});
	it('finds terms on the page', () => {
		expect(termOnPage('Freelance Designers', page)).toBe(true);
		expect(termOnPage('payroll', page)).toBe(false);
		expect(normalizeForMatch('A —’B')).toBe("a -'b");
	});
});

function assessment(over: Partial<ModelAssessment> = {}): ModelAssessment {
	return sanitizeAssessment({
		human: { whatItSeemsLike: 'w', oneSentenceValueProp: 'v', bestGuessAudience: 'a', confusions: ['c'] },
		ai: { aiSummary: 's', indexerRead: 'i', missingKeywords: [] },
		criteria: Object.fromEntries(MODEL_CRITERIA.map((id) => [id, { rating: 2, evidence: [], reason: '' }])),
		issues: [],
		copy: { suggestedHeadline: 'h', suggestedSubheadline: 's', suggestedCTA: 'c' },
		plan: { nextSteps: [] },
		prompts: { aiSeoPrompt: 'p' },
		...over,
	});
}

function issue(over: Record<string, unknown>) {
	return {
		title: 'Issue',
		pillar: 'human_understanding',
		category: 'business_clarity',
		kind: 'observation',
		severity: 'medium',
		evidence: { quote: '', element: 'H1' },
		explanation: 'e',
		fix: 'f',
		impact: 'medium',
		effort: 'low',
		...over,
	};
}

function analyse(text: ModelAssessment, truncated = false) {
	const { evidence, html } = fixture('average-bakery');
	return buildAnalysis({
		text,
		reviews: [text],
		evidence,
		technical: technicalReportFromEvidence(evidence.finalUrl, evidence),
		page: pageText([html.replace(/<[^>]+>/g, ' ')]),
		coverage: { reviewedChars: 100, totalChars: truncated ? 900 : 100, truncated },
	});
}

describe('analysis rules', () => {
	it('rejects categories outside the model taxonomy', () => {
		const a = sanitizeAssessment({
			...assessment(),
			issues: [issue({ category: 'structured_data' }), issue({ category: 'accessibility' }), issue({ category: 'made_up' }), issue({ title: 'ok' })],
		});
		expect(a.issues.map((i) => i.title)).toEqual(['ok']);
		expect(MODEL_CATEGORIES).not.toContain('structured_data');
	});

	it('verifies quotes found on the page (finding stays an AI judgement) and removes invented ones', () => {
		const a = analyse(
			assessment({
				issues: [
					issue({ title: 'Generic hero', evidence: { quote: 'Baked fresh every morning', element: 'H1' } }),
					issue({ title: 'Invented', evidence: { quote: 'We are award-winning', element: 'body' } }),
				] as never,
			}),
		);
		const hero = a.issues.find((i) => i.issue === 'Generic hero')!;
		expect(hero.evidence).toMatchObject({
			confidence: 'inferred',
			verified: true,
			kind: 'page_text',
			quote: 'Baked fresh every morning',
		});
		const invented = a.issues.find((i) => i.issue === 'Invented')!;
		expect(invented.evidence).toMatchObject({ confidence: 'inferred', verified: false, kind: 'inference', quote: null });
		expect(a.review.removed.unverifiedQuotes).toBe(1);
	});

	it('drops "absent" findings when the model saw only part of the page', () => {
		const text = assessment({ issues: [issue({ title: 'No prices', kind: 'absence', category: 'pricing_clarity' })] as never });
		expect(analyse(text, false).issues.some((i) => i.issue === 'No prices')).toBe(true);
		const cut = analyse(text, true);
		expect(cut.issues.some((i) => i.issue === 'No prices')).toBe(false);
		expect(cut.review.removed.absenceClaims).toBe(1);
	});

	it('drops visual claims: the reviewer sees text, not the rendered page (BUG-022)', () => {
		const a = analyse(
			assessment({
				issues: [
					issue({ title: 'Primary CTA is visually weak compared to other links', category: 'conversion_cta' }),
					issue({ title: 'Button colour has low contrast', category: 'conversion_cta' }),
					issue({ title: 'Two competing CTAs: "Order" and "Call us"', category: 'conversion_cta' }),
				] as never,
			}),
		);
		expect(a.issues.map((i) => i.issue)).not.toContain('Primary CTA is visually weak compared to other links');
		expect(a.issues.map((i) => i.issue)).not.toContain('Button colour has low contrast');
		expect(a.issues.map((i) => i.issue)).toContain('Two competing CTAs: "Order" and "Call us"');
		expect(a.review.removed.visualClaims).toBe(2);
	});

	it('explains every lost AI Understanding point with an issue and a fix (BUG-020)', () => {
		const a = analyse(assessment());
		const gaps = a.issues.filter((i) => i.id.startsWith('gap-'));
		// Ratings of 2 on the AI model criteria lose points, and no model issue covers the AI pillar.
		const modelGap = gaps.find((i) => i.id === 'gap-business_identification');
		expect(modelGap).toMatchObject({ source: 'model', pillar: 'ai_understanding', category: 'business_information' });
		expect(modelGap!.evidence).toMatchObject({ confidence: 'inferred', kind: 'inference', verified: false });
		// Every measured gap carries a recommendation and measured evidence, and no
		// gap duplicates a check issue on the same problem.
		for (const g of gaps.filter((i) => i.source === 'check')) {
			expect(g.fix?.length ?? 0).toBeGreaterThan(10);
			expect(g.evidence).toMatchObject({ confidence: 'confirmed', kind: 'measurement' });
		}
		const lostSubs = a.breakdown.ai
			.filter((c) => c.method === 'deterministic')
			.flatMap((c) => (c.checks ?? []).filter((k) => k.got !== null && k.got < k.points));
		expect(lostSubs.length).toBeGreaterThan(0);
		for (const k of lostSubs) {
			const byGap = a.issues.some((i) => i.id.startsWith('gap-') && i.issue.includes(k.label));
			const byCheck = a.issues.some((i) => i.id === `check-${SUB_CHECK[k.label]}`);
			expect(byGap || byCheck, k.label).toBe(true);
			expect(byGap && byCheck, `${k.label} reported twice`).toBe(false);
		}
	});

	it('does not add a model gap issue when a model issue already covers the AI pillar', () => {
		const a = analyse(
			assessment({ issues: [issue({ title: 'Service area unclear', pillar: 'ai_understanding', category: 'business_information' })] as never }),
		);
		expect(a.issues.some((i) => i.id === 'gap-business_identification')).toBe(false);
	});

	it('keeps gap and fix on model criteria, capped in size', () => {
		const a = sanitizeAssessment({
			...assessment(),
			criteria: Object.fromEntries(
				MODEL_CRITERIA.map((id) => [id, { rating: 2, evidence: [], reason: 'r', gap: 'g'.repeat(900), fix: 'Add the city.' }]),
			),
		});
		expect(a.criteria.business_identification.gap).toHaveLength(600);
		expect(a.criteria.business_identification.fix).toBe('Add the city.');
	});

	it('files technical issues from checks with measured evidence, in priority order', () => {
		const a = analyse(assessment({ issues: [issue({ title: 'Low', severity: 'low' }), issue({ title: 'Crit', severity: 'critical' })] as never }));
		const sd = a.issues.find((i) => i.category === 'structured_data')!;
		expect(sd).toMatchObject({ id: 'check-json-ld', source: 'check', pillar: 'ai_understanding' });
		expect(sd.evidence).toMatchObject({ confidence: 'confirmed', verified: true });
		expect(a.issues[0].issue).toBe('Crit');
		const order = { critical: 0, high: 1, medium: 2, low: 3 } as const;
		const sev = a.issues.map((i) => order[i.severity!]);
		expect([...sev].sort((x, y) => x - y)).toEqual(sev);
		expect(new Set(a.issues.map((i) => i.id)).size).toBe(a.issues.length);
	});

	it('stores the version, breakdown and checks, and the canonical model reads them back', () => {
		const a = analyse(assessment({ issues: [issue({ title: 'Generic hero' })] as never }));
		const row = scanRowFromAnalysis(a);
		expect(row.scoring_version).toBe(2);
		const report = canonicalFromScanRow({
			id: 's1',
			url: 'https://golden-crumb.example/',
			domain: 'golden-crumb.example',
			created_at: '2026-12-05T10:00:00Z',
			human_score: row.human_score as number,
			ai_score: row.ai_score as number,
			...row,
		});
		expect(report.scoring).toMatchObject({ version: 2, legacy: false });
		expect(report.breakdown?.human).toHaveLength(6);
		expect(report.technical.source).toBe('scan');
		expect(report.checklist.map((c) => c.id)).toEqual(report.issues.map((i) => i.id));
		expect(report.scores.human).toBe(a.scores.human);
	});
});

describe('score versions', () => {
	it('reads legacy rows as v1 and never compares across versions', () => {
		expect(scoringVersionOf({ scoring_version: null, analysis: null, issues: [{ id: 'issue-0', issue: 'x' }] })).toBe(1);
		expect(scoringVersionOf({ issues: [{ id: 'm-1', issue: 'x', category: 'business_clarity' }] })).toBe(2);
		expect(scoringVersionOf({ scoring_version: 2 })).toBe(2);
		expect(scoresComparable(1, 2)).toBe(false);
		expect(scoresComparable(2, 2)).toBe(true);
	});

	it('the digest does not show a change between scoring versions', () => {
		const base = { domain: 'a.example', scanId: 's', topFix: null, unsubscribeUrl: 'u' };
		const across = buildDigest({ ...base, before: { overall: 40, human: 40, ai: 40, version: 1 }, after: { overall: 70, human: 70, ai: 70, version: 2 } });
		expect(across.subject).toBe('Your a.example score is 70');
		expect(across.text).toMatch(/not directly comparable/);
		expect(across.text).toMatch(/Human Understanding: 70 · AI Understanding: 70/);
		const same = buildDigest({ ...base, before: { overall: 60, human: 60, ai: 60, version: 2 }, after: { overall: 70, human: 70, ai: 70, version: 2 } });
		expect(same.subject).toMatch(/moved from 60 to 70/);
	});
});

describe('reviewer prompt', () => {
	it('has no score anchoring and asks for ratings, not scores', () => {
		expect(INSTRUCTIONS).not.toMatch(/20.55|most websites score|be strict/i);
		expect(INSTRUCTIONS).toMatch(/There is no expected score range/);
		const props = (REPORT_SCHEMA as { properties: Record<string, unknown> }).properties;
		expect(Object.keys(props)).toEqual(['human', 'ai', 'criteria', 'issues', 'copy', 'plan', 'prompts']);
		expect(JSON.stringify(REPORT_SCHEMA)).not.toMatch(/clarityScore|aiSeoScore/);
	});
});
