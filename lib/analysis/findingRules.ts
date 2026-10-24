// lib/analysis/findingRules.ts
// Small, pure rules applied to findings and generated copy (Phase 02.3 QA,
// 2026-12-11). Used when a scan is built (lib/analysis/scanRow) and when any
// saved report is read (lib/report/canonical), so older v2 reports get the
// same treatment without being rewritten.

/**
 * Claims about how a page LOOKS. Scans read text only, so such a claim has
 * no visual evidence behind it (BUG-022). Matched on the finding's title and
 * explanation, not on the fix.
 */
const VISUAL_CLAIM =
	/\b(visual(ly)?|colou?rs?|contrast|fonts?|typography|stands? out|eye[- ]catching|prominen(t|ce|tly)|placement|above the fold|layout|whitespace|spacing|button (size|style|colou?r)|visual design)\b/i;

export function isVisualClaim(...texts: Array<string | null | undefined>): boolean {
	return texts.some((t) => !!t && VISUAL_CLAIM.test(t));
}

/** Words that make generated copy generic (BUG-023). */
export const COPY_BUZZWORDS = [
	'unlock',
	'potential',
	'elevate',
	'empower',
	'transform',
	'revolutionize',
	'revolutionise',
	'next level',
	'seamless',
	'cutting-edge',
	'cutting edge',
	'world-class',
	'solutions',
	'supercharge',
	'game-changing',
	'game changer',
	'unleash',
	'take your',
];

export type CopyDraft = { headline: string | null; subheadline: string | null; cta: string | null };

/**
 * Checks of suggested copy that need no model: buzzwords and size. Returns
 * short, user-facing warnings (empty when the copy passes). It cannot judge
 * whether the copy is true or specific; the prompt asks the model to judge
 * its own copy against the clarity criteria.
 */
export function copyWarnings(copy: CopyDraft): string[] {
	const out: string[] = [];
	const hits = (t: string | null) =>
		t ? COPY_BUZZWORDS.filter((w) => new RegExp(`\\b${w.replace(/[-\s]/g, '[-\\s]')}\\b`, 'i').test(t)) : [];
	const words = [...new Set([...hits(copy.headline), ...hits(copy.subheadline), ...hits(copy.cta)])];
	if (words.length) {
		out.push(`Generic wording (${words.map((w) => `"${w}"`).join(', ')}): say what you offer and for whom instead.`);
	}
	const count = (t: string | null) => (t ? t.trim().split(/\s+/).length : 0);
	if (count(copy.headline) > 14) out.push('The headline is long: aim for 14 words or fewer.');
	if (count(copy.cta) > 7) out.push('The call to action is long: aim for 2-6 words.');
	return out;
}

const STOP = new Set(
	'a an and are as at be by for from has have in into is it its of on or our the their this to was with your you add make more use show strong stronger clear clearer improve enhance'.split(
		' ',
	),
);
const tokens = (s: string) =>
	new Set(
		s
			.toLowerCase()
			.replace(/[^a-z0-9\s]/g, ' ')
			.split(/\s+/)
			.map((w) => w.replace(/s$/, ''))
			.filter((w) => w.length > 2 && !STOP.has(w)),
	);

/**
 * Which issue an action-plan step is about (BUG-024), for plans saved without
 * an explicit link: the issue sharing the most content words with the step's
 * title, if it shares at least two. Conservative: no link rather than a wrong one.
 */
export function linkStepToIssue(
	step: { title: string; details: string },
	issues: Array<{ id: string; title: string; fix: string }>,
): string | null {
	const st = tokens(`${step.title} ${step.details}`);
	let best: { id: string; score: number } | null = null;
	for (const i of issues) {
		const it = tokens(`${i.title} ${i.fix}`);
		let score = 0;
		for (const w of tokens(step.title)) if (it.has(w)) score += 2;
		for (const w of st) if (it.has(w)) score += 1;
		if (!best || score > best.score) best = { id: i.id, score };
	}
	return best && best.score >= 4 ? best.id : null;
}
