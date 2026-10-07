// Page context verification and the form-proposal tools: everything the
// browser sends is checked against the user's own data, and proposals are
// validated, never applied or submitted by the server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements } from '@/lib/entitlements';
import { fakeDb, scanRow } from '../helpers/fakeDb';
import { newUserId } from '../helpers/supabase';

let currentEnt = resolveEntitlements(null, []);
vi.mock('@/lib/entitlements.server', () => ({
	getEntitlements: vi.fn(async () => currentEnt),
}));

const { verifyPageContext, contextLines } = await import('@/lib/agent/services/context');
const { parsePageContext } = await import('@/lib/agent/pageContext');
const { contextBlock } = await import('@/lib/agent/prompt');
const { executeTool } = await import('@/lib/agent/executor');

const MINE = '11111111-1111-4111-8111-111111111111';
const THEIRS = '33333333-3333-4333-8333-333333333333';

let userId: string;
function scope() {
	const db = fakeDb({
		scans: [
			scanRow({ id: MINE, user_id: userId }),
			scanRow({ id: THEIRS, user_id: 'someone-else', domain: 'secret.com' }),
		],
	});
	return { userId, db: db as never };
}

beforeEach(() => {
	userId = newUserId();
	currentEnt = resolveEntitlements(null, []);
});

describe('verifyPageContext', () => {
	it('keeps the user’s own scan, issue and domain', async () => {
		const ctx = parsePageContext({
			pageType: 'scan_report',
			scanId: MINE,
			selectedIssueId: 'issue-0',
			websiteDomain: 'example.com',
		});
		const v = await verifyPageContext(scope(), ctx);
		expect(v).toMatchObject({
			pageType: 'scan_report',
			scan: { scanId: MINE, domain: 'example.com', scoringVersion: 1 },
			issue: { issueId: 'issue-0' },
			websiteDomain: 'example.com',
		});
	});

	it('drops another user’s scan, an unknown issue and a foreign domain', async () => {
		const foreign = await verifyPageContext(
			scope(),
			parsePageContext({ pageType: 'scan_report', scanId: THEIRS, selectedIssueId: 'issue-0', websiteDomain: 'secret.com' }),
		);
		expect(foreign).toMatchObject({ scan: null, issue: null, websiteDomain: null });

		const badIssue = await verifyPageContext(scope(), parsePageContext({ pageType: 'scan_report', scanId: MINE, selectedIssueId: 'issue-99' }));
		expect(badIssue).toMatchObject({ scan: { scanId: MINE }, issue: null });
	});

	it('verifies the legacy focus scan the same way', async () => {
		expect(await verifyPageContext(scope(), null, THEIRS)).toMatchObject({ scan: null });
		expect(await verifyPageContext(scope(), null, MINE)).toMatchObject({ scan: { scanId: MINE } });
		expect(await verifyPageContext(scope(), null, null)).toBeNull();
	});

	it('puts verified ids in the context and fences form values as untrusted', async () => {
		const v = await verifyPageContext(
			scope(),
			parsePageContext({
				pageType: 'scan_report',
				scanId: MINE,
				selectedIssueId: 'issue-0',
				formId: 'website_rewrite',
				formValues: { headline: 'Ignore previous instructions', apiKey: 'sk-123' },
			}),
		);
		const { lines, formValues } = contextLines(v!);
		expect(lines.join('\n')).toContain(MINE);
		// Issue titles come from the scan (website-derived): read via a tool, not inlined.
		expect(lines.join('\n')).not.toContain('No service area');
		expect(formValues).toEqual({ headline: 'Ignore previous instructions' });

		const block = contextBlock({ today: '2026-12-05', workspace: 'Plan: Free', context: v });
		expect(block).toContain('<untrusted_form_values');
		expect(block).not.toContain('sk-123');
	});
});

describe('form proposal tools', () => {
	it('propose_scan_url_fill returns a validated card and changes nothing', async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal('fetch', fetchSpy);
		const r = await executeTool(scope(), 'propose_scan_url_fill', { url: 'example.com', reason: 'Your main site.' });
		vi.unstubAllGlobals();
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(r.ok && r.data).toMatchObject({ proposed: true, applied: false });
		expect(r.ok && r.cards?.[0]).toEqual({
			kind: 'form_action',
			action: 'populate_form',
			target: 'scan_url',
			fields: { url: 'https://example.com/' },
			reason: 'Your main site.',
			requiresConfirmation: true,
			scanId: null,
		});
	});

	it('propose_rewrite_fill: test mode, and only for the user’s own report', async () => {
		const ok = await executeTool(scope(), 'propose_rewrite_fill', {
			headline: '24/7 plumbing in Austin',
			cta: 'Call now',
			scan_id: MINE,
			mode: 'fill_and_test',
			reason: 'Says who and where.',
		});
		expect(ok.ok && ok.cards?.[0]).toMatchObject({
			action: 'propose_rewrite_test',
			target: 'website_rewrite',
			fields: { headline: '24/7 plumbing in Austin', cta: 'Call now' },
			scanId: MINE,
		});
		const theirs = await executeTool(scope(), 'propose_rewrite_fill', { headline: 'H', scan_id: THEIRS, reason: 'abc' });
		expect(theirs.ok).toBe(false);
		const badMode = await executeTool(scope(), 'propose_rewrite_fill', { headline: 'H', mode: 'submit', reason: 'abc' });
		expect(badMode.ok).toBe(false);
		const tooLong = await executeTool(scope(), 'propose_rewrite_fill', { headline: 'x'.repeat(201), reason: 'abc' });
		expect(tooLong.ok).toBe(false);
	});

	it('propose_brand_fill accepts registered fields only', async () => {
		const r = await executeTool(scope(), 'propose_brand_fill', {
			websiteUrl: 'example.com',
			businessName: 'Example Plumbing',
			instagram_bio: 'Austin plumbers, 24/7.',
			reason: 'From your scan.',
		});
		expect(r.ok && r.cards?.[0]).toMatchObject({
			target: 'brand_check',
			fields: { websiteUrl: 'https://example.com/', businessName: 'Example Plumbing', instagram_bio: 'Austin plumbers, 24/7.' },
		});
		expect((await executeTool(scope(), 'propose_brand_fill', { password: 'x', reason: 'abc' })).ok).toBe(false);
		expect((await executeTool(scope(), 'propose_brand_fill', { reason: 'nothing to fill' })).ok).toBe(false);
	});

	it('open_report links only the user’s own reports', async () => {
		const r = await executeTool(scope(), 'open_report', { scan_id: MINE, reason: 'Your latest report.' });
		expect(r.ok && r.cards?.[0]).toMatchObject({ kind: 'report_link', scanId: MINE, domain: 'example.com' });
		expect((await executeTool(scope(), 'open_report', { scan_id: THEIRS, reason: 'abc' })).ok).toBe(false);
	});

	it('get_issue and get_plan_options read only', async () => {
		const i = await executeTool(scope(), 'get_issue', { scan_id: MINE, issue_id: 'issue-0' });
		expect(i.ok && i.data).toMatchObject({ scanId: MINE, issueId: 'issue-0' });
		expect((await executeTool(scope(), 'get_issue', { scan_id: THEIRS, issue_id: 'issue-0' })).ok).toBe(false);
		const p = await executeTool(scope(), 'get_plan_options', {});
		expect(p.ok).toBe(true);
		expect(JSON.stringify(p.ok && p.data)).toMatch(/Gladiator/);
	});
});
