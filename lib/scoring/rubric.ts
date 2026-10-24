// lib/scoring/rubric.ts
// Scoring v2: transparent, versioned rubrics for Human Understanding and AI
// Understanding (docs/architecture/SCORING-ENGINE.md). Pure.
//
// Each pillar is 100 points split across criteria:
//   * model criteria: a model rates the page 0-4 against fixed level
//     descriptions and must quote the page. Code verifies the quotes; a
//     rating of 3 or 4 without a verified quote is capped at 2 (a strong
//     claim needs evidence on the page). Points = available x rating / 4.
//   * deterministic criteria: computed from measured SiteEvidence, with
//     sub-points per fact. Facts that could not be checked (e.g. robots.txt
//     timed out) are left out and the criterion is scaled over what was
//     checked; this is stated in the criterion's note.
// The final pillar score is the sum of earned points, rounded, in code.
// There is no curve and no target range: a page earns what it shows.

import type { Pillar } from '@/lib/analysis/taxonomy';
import type { SiteEvidence } from '@/lib/analysis/siteEvidence';
import { clampScore } from '@/lib/score';
import { SCORING_VERSION, type CriterionScore, type ScoreBreakdown } from '@/lib/scoring/types';

export type ModelCriterionId =
	| 'business_clarity'
	| 'value_proposition'
	| 'audience_clarity'
	| 'trust_credibility'
	| 'calls_to_action'
	| 'content_consistency'
	| 'business_identification'
	| 'information_completeness';

export type DeterministicCriterionId =
	| 'content_accessibility'
	| 'semantic_structure'
	| 'structured_data'
	| 'technical_discoverability';

export type CriterionDef = {
	id: ModelCriterionId | DeterministicCriterionId;
	pillar: Pillar;
	label: string;
	points: number;
	method: 'model' | 'deterministic';
	/** For model criteria: what the 0-4 levels mean (shown to the model). */
	levels?: [string, string, string, string, string];
	question: string;
};

export const RUBRIC: CriterionDef[] = [
	// ── Human Understanding (100) ──
	{
		id: 'business_clarity',
		pillar: 'human_understanding',
		label: 'Business clarity',
		points: 25,
		method: 'model',
		question: 'Can a first-time visitor tell what this business does or sells from the first screen (title, H1, opening text)?',
		levels: [
			'Cannot tell what the business does.',
			'Only a vague category can be guessed (e.g. "some kind of software").',
			'The offering is stated but buried, generic or needs reading further down.',
			'The first screen states what is offered in concrete words.',
			'The first screen states exactly what is offered, concretely and unmistakably, with no guessing.',
		],
	},
	{
		id: 'value_proposition',
		pillar: 'human_understanding',
		label: 'Value proposition',
		points: 20,
		method: 'model',
		question: 'Does the page say why a customer should choose this: a specific outcome or benefit, not just buzzwords?',
		levels: [
			'No benefit or reason to choose is given.',
			'Only generic claims or buzzwords (e.g. "innovative solutions").',
			'A benefit is stated but it is generic or not specific to this business.',
			'A specific, concrete benefit or outcome is stated.',
			'A specific benefit with a clear differentiator or proof point (numbers, guarantee, unique approach).',
		],
	},
	{
		id: 'audience_clarity',
		pillar: 'human_understanding',
		label: 'Audience clarity',
		points: 15,
		method: 'model',
		question: 'Does the page say who it is for?',
		levels: [
			'No indication of who it is for.',
			'The audience can only be guessed from context.',
			'A broad audience is implied or named (e.g. "businesses").',
			'A specific audience is named (e.g. "independent dental clinics").',
			'A specific audience is named and the page speaks to their situation.',
		],
	},
	{
		id: 'trust_credibility',
		pillar: 'human_understanding',
		label: 'Trust and credibility',
		points: 15,
		method: 'model',
		question: 'Does the page give reasons to trust it: testimonials, reviews, client names, numbers, credentials, guarantees, a real address or team?',
		levels: [
			'No trust signals in the text.',
			'One weak or unspecific signal (e.g. "trusted by many").',
			'Some specific signals (e.g. one testimonial, or years in business).',
			'Several specific signals (named testimonials, client names, credentials, numbers).',
			'Strong, specific and varied proof that is easy to find.',
		],
	},
	{
		id: 'calls_to_action',
		pillar: 'human_understanding',
		label: 'Calls to action',
		points: 15,
		method: 'model',
		question: 'Is the next step clear: a specific call to action a visitor can take?',
		levels: [
			'No call to action.',
			'Only generic links (e.g. "Learn more") with no clear next step.',
			'A call to action exists but is vague or competes with many others.',
			'A clear, specific call to action (e.g. "Book a free inspection").',
			'A clear, specific primary call to action that matches the offer, repeated where it helps.',
		],
	},
	{
		id: 'content_consistency',
		pillar: 'human_understanding',
		label: 'Content consistency',
		points: 10,
		method: 'model',
		question: 'Do the title, meta description, headings and body describe the same business and offer, without contradictions?',
		levels: [
			'They contradict each other or describe different things.',
			'Mostly inconsistent: the headings and body point in different directions.',
			'Partly consistent, with noticeable mismatches.',
			'Consistent, with minor gaps.',
			'Fully consistent: every element tells the same story.',
		],
	},

	// ── AI Understanding (100) ──
	{
		id: 'business_identification',
		pillar: 'ai_understanding',
		label: 'Business and service identification',
		points: 25,
		method: 'model',
		question: 'From the text alone, could an AI system name the business, its category and its main services or products (and its location if it is a local business)?',
		levels: [
			'An AI could not classify the business.',
			'An AI could guess a broad category only.',
			'Category is clear but services/products or name are vague.',
			'Name, category and main services/products are explicit.',
			'Name, category, services/products and (where relevant) location are explicit and repeated consistently.',
		],
	},
	{
		id: 'information_completeness',
		pillar: 'ai_understanding',
		label: 'Information completeness and consistency',
		points: 15,
		method: 'model',
		question: 'Are the key facts an AI would need to recommend this business present in the text: services or products, who it serves, where (service area or location if relevant), how to contact or buy, and pricing signals where relevant?',
		levels: [
			'Almost none of the key facts are present.',
			'One or two facts present; most are missing.',
			'About half of the relevant facts are present.',
			'Most relevant facts are present and consistent.',
			'All relevant facts are present, specific and consistent.',
		],
	},
	{
		id: 'content_accessibility',
		pillar: 'ai_understanding',
		label: 'Content accessibility',
		points: 15,
		method: 'deterministic',
		question: 'Can crawlers read the content: text in the raw HTML, not noindexed, AI answer bots not blocked?',
	},
	{
		id: 'semantic_structure',
		pillar: 'ai_understanding',
		label: 'Semantic structure',
		points: 15,
		method: 'deterministic',
		question: 'Does the page use one H1, section H2s, a descriptive title, a meta description and a language attribute?',
	},
	{
		id: 'structured_data',
		pillar: 'ai_understanding',
		label: 'Structured data',
		points: 20,
		method: 'deterministic',
		question: 'Does valid JSON-LD say what the business is (Organization, LocalBusiness, Product, Service ...) with its details?',
	},
	{
		id: 'technical_discoverability',
		pillar: 'ai_understanding',
		label: 'Technical discoverability',
		points: 10,
		method: 'deterministic',
		question: 'Sitemap, canonical URL, HTTPS, link-preview tags and llms.txt.',
	},
];

export const MODEL_CRITERIA = RUBRIC.filter((c) => c.method === 'model').map((c) => c.id as ModelCriterionId);

const def = (id: string) => RUBRIC.find((c) => c.id === id)!;

/** A model's rating of one criterion, after sanitising. */
export type CriterionRating = {
	rating: number; // integer 0-4
	evidence: string[]; // quotes as the model gave them
	reason: string;
	/** What is missing for a 4 (empty when rated 4). */
	gap?: string;
	/** How to earn the missing points (empty when rated 4). */
	fix?: string;
};

/** The same rating after quote verification (see lib/analysis/evidenceCheck). */
export type VerifiedRating = CriterionRating & { verifiedEvidence: string[] };

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Points for one model criterion from one or more reviewers' verified
 * ratings. Per reviewer, a rating of 3+ without a verified quote is capped
 * at 2. Several reviewers: the mean of their (capped) ratings.
 */
export function scoreModelCriterion(id: ModelCriterionId, reviews: VerifiedRating[]): CriterionScore {
	const d = def(id);
	if (reviews.length === 0) {
		return {
			id,
			label: d.label,
			pillar: d.pillar,
			earned: 0,
			available: d.points,
			method: 'model',
			rating: null,
			evidence: [],
			note: 'Not assessed.',
		};
	}
	let capped = false;
	const ratings = reviews.map((r) => {
		const raw = Math.min(4, Math.max(0, Math.round(r.rating)));
		if (raw >= 3 && r.verifiedEvidence.length === 0) {
			capped = true;
			return 2;
		}
		return raw;
	});
	const rating = ratings.reduce((a, b) => a + b, 0) / ratings.length;
	const evidence = [...new Set(reviews.flatMap((r) => r.verifiedEvidence))].slice(0, 3);
	const reason = reviews.map((r) => r.reason).find((x) => x.trim()) ?? '';
	const levelText = d.levels?.[Math.round(rating)] ?? '';
	const full = rating >= 4;
	const gap = full
		? ''
		: (reviews.map((r) => r.gap ?? '').find((x) => x.trim()) ??
			(capped ? 'The supporting quote was not found on the page.' : ''));
	const fix = full ? '' : (reviews.map((r) => r.fix ?? '').find((x) => x.trim()) ?? '');
	return {
		id,
		label: d.label,
		pillar: d.pillar,
		earned: round1((d.points * rating) / 4),
		available: d.points,
		method: 'model',
		rating: round1(rating),
		evidence,
		note: [
			reason || levelText,
			capped ? 'Rating capped at 2 of 4: the supporting quote was not found on the page.' : '',
		]
			.filter(Boolean)
			.join(' '),
		gap,
		fix,
	};
}

type Sub = { label: string; points: number; got: number | null }; // got null = could not check

function deterministic(id: DeterministicCriterionId, subs: Sub[]): CriterionScore {
	const d = def(id);
	const known = subs.filter((s) => s.got !== null);
	const knownMax = known.reduce((a, s) => a + s.points, 0);
	const knownGot = known.reduce((a, s) => a + (s.got ?? 0), 0);
	const unchecked = subs.filter((s) => s.got === null).map((s) => s.label);
	// Scale over what could be checked, so an unreachable robots.txt neither
	// costs nor earns points.
	const earned = knownMax === 0 ? 0 : round1((d.points * knownGot) / knownMax);
	return {
		id,
		label: d.label,
		pillar: d.pillar,
		earned,
		available: d.points,
		method: 'deterministic',
		rating: null,
		evidence: subs.map((s) =>
			s.got === null ? `${s.label}: could not check` : `${s.label}: ${round1(s.got)}/${s.points}`,
		),
		note: unchecked.length
			? `Measured. Not checked (scaled over the rest): ${unchecked.join(', ')}.`
			: 'Measured from the page.',
		checks: subs.map((s) => ({ label: s.label, points: s.points, got: s.got === null ? null : round1(s.got) })),
		gap: subs
			.filter((s) => s.got !== null && s.got < s.points)
			.map((s) => `${s.label}: ${round1(s.got ?? 0)} of ${s.points}`)
			.join('; '),
		fix: subs
			.filter((s) => s.got !== null && s.got < s.points)
			.map((s) => SUB_FIX[s.label] ?? '')
			.filter(Boolean)
			.join(' '),
	};
}

/**
 * How to earn each measured sub-point. Shown in the breakdown and used for
 * the deduction recommendations (lib/analysis/scanRow deductionIssues).
 */
export const SUB_FIX: Record<string, string> = {
	'Text in raw HTML': 'Render the main text in the HTML the server sends (server-side rendering or static generation), so crawlers that do not run JavaScript can read it.',
	'Not noindexed': 'Remove the noindex robots meta tag (or X-Robots-Tag header) from the page.',
	'AI answer bots allowed': 'Allow AI answer bots (for example OAI-SearchBot, PerplexityBot, Claude-SearchBot) in robots.txt.',
	'Exactly one H1': 'Use exactly one H1 that says what the business does.',
	'Two or more H2s': 'Add H2 headings for the main sections (services, who it is for, pricing, contact).',
	'Descriptive title': 'Write a 15-65 character title naming the business and what it offers.',
	'Meta description': 'Write a 70-170 character meta description: what you offer, for whom, and why.',
	'Language attribute': 'Set the page language, e.g. <html lang="en">.',
	'JSON-LD present': 'Add JSON-LD structured data describing the business.',
	'Business type declared': 'Declare the business type in JSON-LD (e.g. Organization, LocalBusiness, SoftwareApplication).',
	'Business details (address, phone, hours)':
		'Add the contact details that apply to your business to the JSON-LD (telephone or contactPoint; address and openingHours only if customers visit a physical location). An online-only business may not be able to earn these points in scoring v2; see the note on business-type relevance.',
	'All JSON-LD valid': 'Fix the JSON-LD so every block parses as valid JSON.',
	Sitemap: 'Publish /sitemap.xml and list it in robots.txt.',
	'Canonical URL': 'Add <link rel="canonical"> pointing to the preferred URL of the page.',
	HTTPS: 'Serve the site over HTTPS only.',
	'Link-preview tags': 'Add og:title, og:description and og:image tags.',
	'llms.txt': 'Publish /llms.txt with a short summary of the business for AI assistants.',
};

/** The four deterministic AI Understanding criteria. */
export function deterministicCriteria(e: SiteEvidence): CriterionScore[] {
	const titleOk = e.title.length >= 15 && e.title.length <= 65;
	const mdOk = e.metaDescription.length >= 70 && e.metaDescription.length <= 170;
	const ogCount = [e.og.title, e.og.description, e.og.image].filter(Boolean).length;
	const tri = (t: 'yes' | 'no' | 'unknown', pts: number) => (t === 'unknown' ? null : t === 'yes' ? pts : 0);
	const details = [e.jsonLd.hasAddress, e.jsonLd.hasPhone, e.jsonLd.hasOpeningHours].filter(Boolean).length;

	return [
		deterministic('content_accessibility', [
			{
				label: 'Text in raw HTML',
				points: 6,
				got: e.rawTextChars >= 600 ? 6 : e.rawTextChars >= 200 ? 3 : 0,
			},
			{ label: 'Not noindexed', points: 4, got: e.noindex ? 0 : 4 },
			{
				label: 'AI answer bots allowed',
				points: 5,
				got: e.robots.status === 'unknown' ? null : e.robots.blockedAnswerBots.length ? 0 : 5,
			},
		]),
		deterministic('semantic_structure', [
			{ label: 'Exactly one H1', points: 4, got: e.h1s.length === 1 ? 4 : 0 },
			{ label: 'Two or more H2s', points: 3, got: e.h2s.length >= 2 ? 3 : e.h2s.length === 1 ? 1.5 : 0 },
			{ label: 'Descriptive title', points: 3, got: titleOk ? 3 : e.title ? 1.5 : 0 },
			{ label: 'Meta description', points: 3, got: mdOk ? 3 : e.metaDescription ? 1.5 : 0 },
			{ label: 'Language attribute', points: 2, got: e.lang ? 2 : 0 },
		]),
		deterministic('structured_data', [
			{ label: 'JSON-LD present', points: 6, got: e.jsonLd.types.length > 0 ? 6 : 0 },
			{ label: 'Business type declared', points: 8, got: e.jsonLd.businessType ? 8 : 0 },
			{
				label: 'Business details (address, phone, hours)',
				points: 3,
				got: details >= 2 ? 3 : details === 1 ? 1.5 : 0,
			},
			{
				label: 'All JSON-LD valid',
				points: 3,
				got: e.jsonLd.blocks === 0 ? 0 : e.jsonLd.parseErrors === 0 ? 3 : 0,
			},
		]),
		deterministic('technical_discoverability', [
			{ label: 'Sitemap', points: 3, got: tri(e.sitemap.status, 3) },
			{ label: 'Canonical URL', points: 2, got: e.canonical ? 2 : 0 },
			{ label: 'HTTPS', points: 2, got: e.https ? 2 : 0 },
			{ label: 'Link-preview tags', points: 2, got: ogCount === 3 ? 2 : ogCount > 0 ? 1 : 0 },
			{ label: 'llms.txt', points: 1, got: tri(e.llmsTxt.status, 1) },
		]),
	];
}

const total = (c: CriterionScore[]) => clampScore(c.reduce((a, x) => a + x.earned, 0));

/**
 * The full v2 breakdown and the two pillar scores.
 * `reviews`: one entry per reviewer (GPT, and Claude for two-model scans),
 * each mapping model criterion id -> verified rating.
 */
export function scorePage(
	evidence: SiteEvidence,
	reviews: Array<Partial<Record<ModelCriterionId, VerifiedRating>>>,
): { breakdown: ScoreBreakdown; human: number; ai: number } {
	const model = (id: ModelCriterionId) =>
		scoreModelCriterion(
			id,
			reviews.map((r) => r[id]).filter((x): x is VerifiedRating => Boolean(x)),
		);
	const human = RUBRIC.filter((c) => c.pillar === 'human_understanding').map((c) => model(c.id as ModelCriterionId));
	const det = deterministicCriteria(evidence);
	const ai = RUBRIC.filter((c) => c.pillar === 'ai_understanding').map((c) =>
		c.method === 'model' ? model(c.id as ModelCriterionId) : det.find((d) => d.id === c.id)!,
	);
	return {
		breakdown: { version: SCORING_VERSION, human, ai },
		human: total(human),
		ai: total(ai),
	};
}

/** Rubric text for the model prompt: criteria, questions and 0-4 levels. */
export function rubricForPrompt(): string {
	return RUBRIC.filter((c) => c.method === 'model')
		.map(
			(c) =>
				`${c.id} (${c.label}): ${c.question}\n${(c.levels ?? []).map((l, i) => `  ${i} = ${l}`).join('\n')}`,
		)
		.join('\n\n');
}
