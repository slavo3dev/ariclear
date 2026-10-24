// Rules applied to model output without another model call (BUG-022, BUG-023,
// BUG-024): visual claims, generic copy, and action-step to issue links.
import { describe, expect, it } from 'vitest';
import { copyWarnings, isVisualClaim, linkStepToIssue } from '@/lib/analysis/findingRules';

describe('isVisualClaim', () => {
	it('flags claims about how the page looks (the Dec 11 CTA finding)', () => {
		expect(isVisualClaim('Primary CTA is visually weak compared to other links')).toBe(true);
		expect(isVisualClaim('Low contrast on the hero button')).toBe(true);
		expect(isVisualClaim('', 'The button colour does not stand out')).toBe(true);
		expect(isVisualClaim('The signup form sits above the fold')).toBe(true);
	});

	it('does not flag text-based findings', () => {
		expect(isVisualClaim('Two competing calls to action: "Start free" and "Book a demo"')).toBe(false);
		expect(isVisualClaim('The headline does not say who the product is for', null, undefined)).toBe(false);
		expect(isVisualClaim('No pricing information is given')).toBe(false);
	});
});

describe('copyWarnings', () => {
	it('flags the generic Dec 11 headline', () => {
		const w = copyWarnings({
			headline: "Unlock Your Website's Potential with AriClear",
			subheadline: 'Get instant insights on how well your site communicates to visitors and AI.',
			cta: 'Start Your Free Analysis Now',
		});
		expect(w).toHaveLength(1);
		expect(w[0]).toMatch(/"unlock".*"potential"/);
	});

	it('passes specific copy and flags long copy', () => {
		expect(
			copyWarnings({
				headline: 'See how clearly visitors and AI understand your website',
				subheadline: 'A scored report for small-business owners, with fixes ranked by impact.',
				cta: 'Scan my website',
			}),
		).toEqual([]);
		const long = copyWarnings({
			headline: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen',
			subheadline: null,
			cta: 'click here to start your very own free trial today',
		});
		expect(long).toEqual([
			'The headline is long: aim for 14 words or fewer.',
			'The call to action is long: aim for 2-6 words.',
		]);
	});

	it('matches whole words only', () => {
		expect(copyWarnings({ headline: 'Potentially useful tools for bakers', subheadline: null, cta: null })).toEqual([]);
	});
});

describe('linkStepToIssue', () => {
	const issues = [
		{ id: 'trust', title: 'Trust signals are thin: no testimonials or client logos', fix: 'Add two customer testimonials and client logos.' },
		{ id: 'cta', title: 'Competing calls to action', fix: 'Keep one primary call to action.' },
	];

	it('links a plan step to the issue it is about (Dec 11 "Enhance Trust Signals")', () => {
		expect(
			linkStepToIssue({ title: 'Enhance Trust Signals', details: 'Add testimonials and client logos near the hero.' }, issues),
		).toBe('trust');
	});

	it('returns null rather than a weak guess', () => {
		expect(linkStepToIssue({ title: 'Publish a blog', details: 'Write monthly articles.' }, issues)).toBeNull();
		expect(linkStepToIssue({ title: 'Anything', details: '' }, [])).toBeNull();
	});
});
