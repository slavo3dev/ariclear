// tests/fixtures/reports/rows.ts
// Saved `scans` rows for report and PDF tests and sample PDFs.
//   legacyRow: shaped like the 2026-12-05 QA report of ariclear.com
//              (scoring v1: no category, severity, breakdown or checks).
//   v2Row:     a rubric-scored (v2) scan with breakdown, evidence and checks.
//   stressRow: v2 with 32 issues, very long titles and paragraphs.

import type { ScanRowLike } from '@/lib/report/canonical';
import type { CriterionScore } from '@/lib/scoring/types';

const AUDIENCE =
	'Small and medium-sized business owners, marketing managers, founders of early-stage startups and agencies that manage several client websites, who want to know whether people and AI assistants understand what their business does, and who are comparing website audit tools before choosing one.';

export const legacyRow: ScanRowLike = {
	id: '22222222-2222-4222-8222-222222222222',
	url: 'https://ariclear.com/',
	domain: 'ariclear.com',
	created_at: '2026-12-05T09:12:00.000Z',
	overall_score: 61,
	human_score: 58,
	ai_score: 64,
	technical_score: 79,
	human_clarity_description:
		'A tool that scans a website and tells you whether visitors and AI systems understand what the business does. It seems aimed at business owners who want clearer homepages.',
	human_value_prop: 'See how clearly people and AI understand your website, and get the exact fixes to make it clearer.',
	human_audience: AUDIENCE,
	human_confusions: [
		'Is this an SEO tool or a copywriting tool?',
		'What do I get for free before I have to pay?',
		'How is the score calculated - can I trust it?',
		'Does this check my whole site or only the homepage?',
	],
	ai_comprehension: 'AriClear is a SaaS website analysis tool that scores how clearly a homepage communicates to people and to AI systems.',
	ai_indexer_read: 'Main topic: website clarity analysis. Entities: AriClear (product), website owners (audience). Pricing signals present.',
	ai_missing_keywords: ['website audit tool', 'homepage clarity checker', 'AI search readiness', 'website copy feedback'],
	suggested_headline: 'Find out if customers - and AI - understand your website in 60 seconds',
	suggested_subheadline: 'AriClear scans your homepage and shows exactly what confuses visitors and AI assistants, with fixes you can paste in today.',
	suggested_cta: 'Scan my website free',
	action_plan: [
		{ title: 'Rewrite the hero headline to say what AriClear does', impact: 'high', effort: 'low', details: 'Replace the current H1 with a plain statement of the outcome and the audience. Keep it under 12 words.' },
		{ title: 'Explain the scoring method under the score preview', impact: 'high', effort: 'medium', details: 'Add two sentences under the demo score that say what is measured and how, with a link to the methodology.' },
		{ title: 'Add a pricing summary to the homepage', impact: 'medium', effort: 'low', details: 'A three-column summary of the plans with the free tier first, linking to /pricing.' },
	],
	ai_prompt: 'Rewrite the hero section of ariclear.com ...',
	issues: [
		{ id: 'issue-0', issue: 'The hero headline describes a feeling ("clarity") rather than what the product does, so first-time visitors cannot tell it is a website scanner', whyItHurts: 'Visitors decide in seconds; an abstract headline makes them guess.', fix: 'Say what it is: "Scan your website and see what confuses customers and AI".' },
		{ id: 'issue-1', issue: 'No explanation of how the clarity score is calculated', whyItHurts: 'A number without a method is hard to trust.', fix: 'Add a short methodology note and link.' },
		{ id: 'issue-2', issue: 'Free plan limits are not stated near the call to action', whyItHurts: 'Uncertainty about cost lowers sign-ups.', fix: 'Add "1 free scan, no card needed" next to the button.' },
		{ id: 'issue-3', issue: 'Social proof is missing above the fold', whyItHurts: 'New brands need trust signals early.', fix: 'Add one customer quote or a count of sites scanned.' },
	],
	checklist: [
		{ id: 'issue-0', label: 'The hero headline describes a feeling ("clarity") rather than what the product does, so first-time visitors cannot tell it is a website scanner', checked: true },
		{ id: 'issue-1', label: 'No explanation of how the clarity score is calculated', checked: false },
		{ id: 'issue-2', label: 'Free plan limits are not stated near the call to action', checked: true },
		{ id: 'issue-3', label: 'Social proof is missing above the fold', checked: false },
	],
	suggestions: ['Add Organization JSON-LD with logo and sameAs', 'Add an llms.txt summary'],
};

const crit = (
	id: string,
	label: string,
	pillar: CriterionScore['pillar'],
	earned: number,
	available: number,
	method: CriterionScore['method'],
	note: string,
	evidence: string[] = [],
): CriterionScore => ({ id, label, pillar, earned, available, method, rating: method === 'model' ? Math.round((earned / available) * 4) : null, evidence, note });

const human: CriterionScore[] = [
	crit('business_clarity', 'Business clarity', 'human_understanding', 18.75, 25, 'model', 'The hero says it is a plumbing service in Austin.', ['24/7 emergency plumbing in Austin']),
	crit('value_proposition', 'Value proposition', 'human_understanding', 10, 20, 'model', 'The benefit is generic.', ['Quality service you can trust']),
	crit('audience_clarity', 'Audience clarity', 'human_understanding', 11.25, 15, 'model', 'Homeowners are named.', ['for Austin homeowners']),
	crit('trust_credibility', 'Trust and credibility', 'human_understanding', 7.5, 15, 'model', 'Reviews mentioned but not shown.'),
	crit('calls_to_action', 'Calls to action', 'human_understanding', 15, 15, 'model', 'Clear phone CTA.', ['Call (512) 555-0100']),
	crit('content_consistency', 'Content consistency', 'human_understanding', 5, 10, 'model', 'Service list differs between sections.'),
];
const ai: CriterionScore[] = [
	crit('business_identification', 'Business and service identification', 'ai_understanding', 18.75, 25, 'model', 'Business type and city are explicit.', ['Licensed plumbers serving Austin, TX']),
	crit('content_accessibility', 'Content accessibility', 'ai_understanding', 15, 15, 'deterministic', 'Text is in the raw HTML; AI answer bots allowed.', ['3,412 characters without JavaScript']),
	crit('semantic_structure', 'Semantic structure', 'ai_understanding', 10, 15, 'deterministic', 'One H1, but only one H2.', ['H1: 24/7 emergency plumbing in Austin']),
	crit('structured_data', 'Structured data', 'ai_understanding', 15, 15, 'deterministic', 'LocalBusiness JSON-LD found.', ['Plumber', 'LocalBusiness']),
	crit('technical_discoverability', 'Technical discoverability', 'ai_understanding', 6, 10, 'deterministic', 'No sitemap; canonical set.'),
	crit('information_completeness', 'Information completeness and consistency', 'ai_understanding', 10, 20, 'model', 'Opening hours missing from the text.'),
];

const checks = [
	{ id: 'raw-html-content', group: 'Crawlability', label: 'Content is readable without JavaScript', status: 'pass', impact: 'high', detail: '3412 characters of text are in the raw HTML.' },
	{ id: 'sitemap', group: 'Crawlability', label: 'Sitemap available', status: 'warn', impact: 'medium', detail: 'No sitemap found at /sitemap.xml or in robots.txt.', fix: { label: 'Add to robots.txt', language: 'text', code: 'Sitemap: https://plumb.example/sitemap.xml' } },
	{ id: 'robots', group: 'AI crawlers', label: 'robots.txt does not block AI search bots', status: 'pass', impact: 'high', detail: 'AI answer and search bots are allowed.' },
	{ id: 'json-ld', group: 'Structured data', label: 'Schema.org JSON-LD describes the business', status: 'pass', impact: 'high', detail: 'Found structured data: Plumber, LocalBusiness.' },
	{ id: 'h2', group: 'Page basics', label: 'Sections use H2 headings', status: 'warn', impact: 'low', detail: 'Fewer than 2 H2 headings.' },
	{ id: 'open-graph', group: 'Sharing', label: 'Open Graph tags (link previews)', status: 'fail', impact: 'medium', detail: 'Missing: og:title, og:description, og:image.' },
];

export const v2Row: ScanRowLike = {
	id: '33333333-3333-4333-8333-333333333333',
	url: 'https://plumb.example/',
	domain: 'plumb.example',
	created_at: '2026-12-05T10:00:00.000Z',
	overall_score: 70,
	human_score: 68,
	ai_score: 75,
	technical_score: 72,
	scoring_version: 2,
	analysis: {
		version: 2,
		breakdown: { version: 2, human, ai },
		technical: { score: 72, checks },
		review: { reviewedChars: 3412, totalChars: 3412, truncated: false },
	},
	human_clarity_description: 'An emergency plumbing company in Austin.',
	human_value_prop: 'Fast, licensed plumbers in Austin, day and night.',
	human_audience: 'Austin homeowners with an urgent plumbing problem.',
	human_confusions: ['Do you charge extra at night?', 'Which neighbourhoods do you cover?'],
	ai_comprehension: 'A local plumbing business in Austin, TX offering emergency repairs.',
	ai_indexer_read: 'Plumber (LocalBusiness), Austin TX, emergency repairs, phone number present.',
	ai_missing_keywords: ['water heater repair austin', 'drain cleaning'],
	suggested_headline: '24/7 emergency plumbers in Austin - at your door in 60 minutes',
	suggested_subheadline: 'Licensed, insured plumbers for Austin homeowners. Upfront prices, no call-out fee.',
	suggested_cta: 'Call now: (512) 555-0100',
	action_plan: [{ title: 'Show reviews in the hero', impact: 'high', effort: 'low', details: 'Add the Google rating and two short quotes under the headline.' }],
	issues: [
		{ id: 'tech:open-graph', issue: 'Open Graph tags are missing', whyItHurts: 'Shared links look bare.', fix: 'Add og:title, og:description and og:image.', pillar: 'ai_understanding', category: 'technical_seo', severity: 'medium', impact: 'medium', effort: 'low', evidence: { quote: null, sourceUrl: 'https://plumb.example/', element: '<head>', confidence: 'confirmed', verified: true }, source: 'check' },
		{ id: 'value_proposition:1', issue: 'The value proposition is generic', whyItHurts: '"Quality service you can trust" could describe any business.', fix: 'Lead with speed and price: "At your door in 60 minutes, upfront prices".', pillar: 'human_understanding', category: 'value_proposition', severity: 'high', impact: 'high', effort: 'low', evidence: { quote: 'Quality service you can trust', sourceUrl: 'https://plumb.example/', element: 'Hero subheadline', confidence: 'confirmed', verified: true }, source: 'model' },
		{ id: 'trust_credibility:1', issue: 'Reviews are mentioned but not shown', whyItHurts: 'Claims without proof are weaker.', fix: 'Show the rating and two quotes.', pillar: 'human_understanding', category: 'trust_credibility', severity: 'medium', impact: 'high', effort: 'low', evidence: { quote: 'Hundreds of 5-star reviews', sourceUrl: 'https://plumb.example/', element: 'Hero', confidence: 'inferred', verified: false }, source: 'model' },
	],
	checklist: [
		{ id: 'value_proposition:1', label: 'The value proposition is generic', checked: true },
		{ id: 'tech:open-graph', label: 'Open Graph tags are missing', checked: false },
	],
	suggestions: ['Add og:title, og:description and og:image'],
};

const LONG =
	'This is a deliberately long paragraph used to check that the PDF wraps and paginates text instead of cutting it off. It repeats a realistic explanation of why the issue matters for a first-time visitor who is trying to understand what the business offers, who it serves, and what to do next, and it keeps going so that it needs several lines. ';

export const stressRow: ScanRowLike = {
	...v2Row,
	id: '44444444-4444-4444-8444-444444444444',
	url: 'https://a-very-long-subdomain-name.with-a-long-domain-name-for-testing.example/products/category/sub-category/a-really-long-page-path-that-keeps-going?utm_source=test',
	domain: 'with-a-long-domain-name-for-testing.example',
	human_audience: AUDIENCE + ' ' + AUDIENCE,
	issues: Array.from({ length: 32 }, (_, i) => ({
		id: `stress:${i}`,
		issue: `Issue ${i + 1}: ${'a very long issue title that describes the problem in detail and keeps going well past the width of one line on the page '.repeat(1 + (i % 3))}END${i + 1}`,
		whyItHurts: LONG.repeat(1 + (i % 4)),
		fix: LONG.repeat(1 + ((i + 1) % 3)),
		pillar: i % 2 ? 'human_understanding' : 'ai_understanding',
		category: i % 2 ? 'messaging_positioning' : 'structured_data',
		severity: (['critical', 'high', 'medium', 'low'] as const)[i % 4],
		impact: 'high',
		effort: 'medium',
		evidence: { quote: 'Welcome to our website 😀 ✓ — “quoted”', sourceUrl: 'https://x.example/', element: 'Hero', confidence: 'confirmed', verified: true },
		source: 'model',
	})),
	checklist: Array.from({ length: 32 }, (_, i) => ({ id: `stress:${i}`, label: 'x', checked: i % 3 === 0 })),
	action_plan: Array.from({ length: 12 }, (_, i) => ({ title: `Step ${i + 1} ${'with a long title '.repeat(4)}`, impact: 'high', effort: 'low', details: LONG.repeat(2) })),
};
