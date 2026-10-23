// Ari Agent tools: input validation, ownership, rate limits, safe errors,
// and that propose_scan never starts a scan.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements } from '@/lib/entitlements';
import { fakeDb, scanRow } from '../helpers/fakeDb';
import { newUserId } from '../helpers/supabase';

let currentEnt = resolveEntitlements(null, []);
vi.mock('@/lib/entitlements.server', () => ({
	getEntitlements: vi.fn(async () => currentEnt),
}));

const { executeTool, toolResultText, MAX_TOOL_RESULT_CHARS, TOOL_CALLS_PER_MINUTE } = await import('@/lib/agent/executor');
const { validateInput } = await import('@/lib/agent/schema');
const { TOOLS, toHttpUrl } = await import('@/lib/agent/tools');

const MINE = '11111111-1111-4111-8111-111111111111';
const OLDER = '22222222-2222-4222-8222-222222222222';
const THEIRS = '33333333-3333-4333-8333-333333333333';
const FUTURE = '2099-01-01T00:00:00Z';

let userId: string;
function scope() {
	const db = fakeDb({
		scans: [
			scanRow({ id: MINE, user_id: userId }),
			scanRow({ id: OLDER, user_id: userId, created_at: '2026-10-01T10:00:00.000Z', overall_score: 40 }),
			scanRow({ id: THEIRS, user_id: 'someone-else', created_at: '2026-12-01T10:00:00.000Z', domain: 'other.com' }),
		],
	});
	return { userId, db: db as never };
}

beforeEach(() => {
	userId = newUserId();
	currentEnt = resolveEntitlements(null, []);
});

describe('validateInput', () => {
	const schema = TOOLS.find((t) => t.name === 'get_scan_history')!.inputSchema;

	it('accepts valid input and drops empty optional strings', () => {
		expect(validateInput(schema, { domain: ' example.com ', limit: 5 })).toEqual({ ok: true, value: { domain: 'example.com', limit: 5 } });
		expect(validateInput(schema, { domain: '' })).toEqual({ ok: true, value: {} });
	});

	it('rejects unknown fields, wrong types and out-of-range values', () => {
		expect(validateInput(schema, { user_id: 'x' }).ok).toBe(false);
		expect(validateInput(schema, { limit: '5' }).ok).toBe(false);
		expect(validateInput(schema, { limit: 2.5 }).ok).toBe(false);
		expect(validateInput(schema, { limit: 500 }).ok).toBe(false);
		expect(validateInput(schema, null).ok).toBe(false);
		expect(validateInput(schema, []).ok).toBe(false);
	});

	it('checks required fields and the uuid format', () => {
		const propose = TOOLS.find((t) => t.name === 'propose_scan')!.inputSchema;
		expect(validateInput(propose, { url: 'example.com' }).ok).toBe(false);
		const human = TOOLS.find((t) => t.name === 'get_human_understanding')!.inputSchema;
		expect(validateInput(human, { scan_id: 'not-a-uuid' }).ok).toBe(false);
		expect(validateInput(human, { scan_id: MINE }).ok).toBe(true);
	});

	it('every tool schema is closed (no extra fields)', () => {
		for (const t of TOOLS) {
			expect(t.inputSchema.additionalProperties).toBe(false);
			expect(t.inputSchema.type).toBe('object');
		}
	});
});

describe('executeTool', () => {
	it('refuses unknown tools and invalid input without running anything', async () => {
		expect(await executeTool(scope(), 'delete_everything', {})).toEqual({ ok: false, error: 'Unknown tool "delete_everything".' });
		const bad = await executeTool(scope(), 'get_recommendations', { scan_id: 42 });
		expect(bad.ok).toBe(false);
	});

	it('returns the newest scan of the user, with a summary card', async () => {
		const r = await executeTool(scope(), 'get_latest_scan', {});
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect((r.data as { scanId: string }).scanId).toBe(MINE);
		expect(r.cards?.[0]).toMatchObject({ kind: 'scan_summary', scanId: MINE, overall: 58, human: 52, ai: 64 });
	});

	it('never returns another user’s scan, even by id', async () => {
		const r = await executeTool(scope(), 'get_human_understanding', { scan_id: THEIRS });
		expect(r).toEqual({ ok: false, error: 'No scan with that id in this account.' });
		const ai = await executeTool(scope(), 'get_ai_understanding', { scan_id: THEIRS });
		expect(ai.ok).toBe(false);
		const history = await executeTool(scope(), 'get_scan_history', {});
		expect(history.ok && (history.data as { scans: Array<{ scanId: string }> }).scans.map((s) => s.scanId)).toEqual([MINE, OLDER]);
	});

	it('reads human and AI understanding from the saved scan', async () => {
		const h = await executeTool(scope(), 'get_human_understanding', {});
		expect(h.ok && h.data).toMatchObject({
			scanId: MINE,
			humanUnderstandingScore: 52,
			scoring: { version: 1 },
			// Legacy scan: no breakdown is invented, and no category or severity.
			breakdown: null,
			visitorConfusions: ['Which areas do you serve?'],
			issues: [{ title: 'No service area', markedDone: true, category: null, severity: null }],
		});
		expect(h.ok && (h.data as { breakdownNote: string }).breakdownNote).toMatch(/unavailable/);
		const a = await executeTool(scope(), 'get_ai_understanding', { scan_id: OLDER });
		expect(a.ok && a.data).toMatchObject({ scanId: OLDER, aiUnderstandingScore: 64, structureFixes: ['Add LocalBusiness JSON-LD'], breakdown: null });
	});

	it('returns the saved action plan as a card', async () => {
		const r = await executeTool(scope(), 'get_recommendations', {});
		expect(r.ok && r.cards?.[0]).toMatchObject({ kind: 'recommendations', steps: [{ title: 'Add service areas', impact: 'high' }] });
	});

	it('says there is no scan instead of inventing one', async () => {
		const empty = { userId, db: fakeDb({ scans: [] }) as never };
		expect(await executeTool(empty, 'get_latest_scan', {})).toMatchObject({ ok: true, data: { found: false } });
		expect(await executeTool(empty, 'get_recommendations', {})).toMatchObject({ ok: false });
	});

	it('turns database failures into a safe message', async () => {
		const broken = { userId, db: fakeDb({}, { failTables: ['scans'] }) as never };
		const r = await executeTool(broken, 'get_scan_history', {});
		expect(r).toEqual({ ok: false, error: 'Could not load your scans right now.' });
	});

	it('rate-limits tool calls per user', async () => {
		const s = scope();
		for (let i = 0; i < TOOL_CALLS_PER_MINUTE; i++) {
			expect((await executeTool(s, 'get_scan_history', {})).ok).toBe(true);
		}
		expect(await executeTool(s, 'get_scan_history', {})).toEqual({ ok: false, error: 'Too many tool calls. Wait a minute.' });
	});
});

describe('propose_scan', () => {
	it('only proposes: no network call, scanStarted false, a card with a button', async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal('fetch', fetchSpy);
		currentEnt = resolveEntitlements(
			{ tier: 'pro', websites_limit: null, plan_expires_at: FUTURE, is_comp: false, scans_used_total: 3 },
			['example.com'],
		);
		const r = await executeTool(scope(), 'propose_scan', { url: 'example.com', reason: 'Your last scan is old.' });
		expect(fetchSpy).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
		expect(r.ok && r.data).toMatchObject({ proposed: true, scanStarted: false, allowedByPlan: true });
		expect(r.ok && r.cards?.[0]).toMatchObject({ kind: 'scan_proposal', url: 'https://example.com/', domain: 'example.com', allowed: true });
	});

	it('marks the proposal not allowed when the free scan is used', async () => {
		currentEnt = resolveEntitlements(
			{ tier: 'free', websites_limit: null, plan_expires_at: null, is_comp: false, scans_used_total: 1 },
			['example.com'],
		);
		const r = await executeTool(scope(), 'propose_scan', { url: 'https://example.com', reason: 'Check again' });
		expect(r.ok && r.cards?.[0]).toMatchObject({ allowed: false });
		expect(r.ok && (r.cards?.[0] as { note: string }).note).toMatch(/free scan/);
	});

	it('rejects non-web addresses', async () => {
		const r = await executeTool(scope(), 'propose_scan', { url: 'javascript:alert(1)', reason: 'x y z' });
		expect(r).toEqual({ ok: false, error: 'That is not a valid website address.' });
		expect(toHttpUrl('ftp://example.com')).toBeNull();
		expect(toHttpUrl('https://user:pw@example.com')).toBeNull();
		expect(toHttpUrl('localhost')).toBeNull();
	});
});

describe('toolResultText', () => {
	it('caps the size of what the model receives', () => {
		const text = toolResultText({ ok: true, data: { big: 'x'.repeat(MAX_TOOL_RESULT_CHARS * 2) } });
		expect(text.length).toBeLessThan(MAX_TOOL_RESULT_CHARS + 20);
		expect(text.endsWith('[truncated]')).toBe(true);
		expect(toolResultText({ ok: false, error: 'nope' })).toBe('{"error":"nope"}');
	});
});

describe('scoring versions and the portfolio (Phase 02.3)', () => {
	const V2 = '44444444-4444-4444-8444-444444444444';
	function mixedScope() {
		const db = fakeDb({
			scans: [
				// example.com: latest scan is legacy (v1), 1 open issue (issue-0 is done, issue-1 is not).
				scanRow({
					id: MINE,
					user_id: userId,
					issues: [
						{ id: 'issue-0', issue: 'A', whyItHurts: 'x', fix: 'y' },
						{ id: 'issue-1', issue: 'B', whyItHurts: 'x', fix: 'y' },
					],
				}),
				// second.com: latest scan is v2.
				scanRow({ id: V2, user_id: userId, domain: 'second.com', url: 'https://second.com/', scoring_version: 2, overall_score: 81, created_at: '2026-12-04T10:00:00.000Z' }),
				scanRow({ id: THEIRS, user_id: 'someone-else', domain: 'other.com' }),
			],
		});
		return { userId, db: db as never };
	}

	it('get_portfolio lists every site with its latest scan, version and open issues, and flags mixed versions', async () => {
		const r = await executeTool(mixedScope(), 'get_portfolio', {});
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const card = r.cards![0] as import('@/lib/agent/types').PortfolioCard;
		expect(card.kind).toBe('portfolio');
		expect(card.mixedVersions).toBe(true);
		expect(card.sites.map((s) => s.domain).sort()).toEqual(['example.com', 'second.com']);
		const legacy = card.sites.find((s) => s.domain === 'example.com')!;
		expect(legacy).toMatchObject({ scanId: MINE, scoringVersion: 1, overall: 58, openIssues: 1 });
		expect(card.sites.find((s) => s.domain === 'second.com')).toMatchObject({ scoringVersion: 2, overall: 81 });
		// Nothing from another account; no ranking or average in the data.
		expect(JSON.stringify(r)).not.toContain('other.com');
		const data = r.data as { note: string; legacyDomains: string[] };
		expect(data.note).toMatch(/not directly comparable/);
		expect(data.legacyDomains).toEqual(['example.com']);
		expect(Object.keys(data)).not.toContain('ranking');
		expect(Object.keys(data)).not.toContain('average');
	});

	it('scan cards carry the scoring version', async () => {
		const latest = await executeTool(mixedScope(), 'get_latest_scan', {});
		expect(latest.ok && (latest.cards![0] as { scoringVersion?: number }).scoringVersion).toBe(2);
		const hist = await executeTool(mixedScope(), 'get_scan_history', {});
		const scans = hist.ok ? (hist.cards![0] as import('@/lib/agent/types').ScanHistoryCard).scans : [];
		expect(scans.map((s) => s.scoringVersion)).toEqual([2, 1]);
	});

	it('the context block names each version and warns when they differ', async () => {
		const { getWorkspace, workspaceSummary } = await import('@/lib/agent/services/workspace');
		const text = workspaceSummary(await getWorkspace(mixedScope()));
		expect(text).toContain('scoring v1 (legacy)');
		expect(text).toContain('scoring v2');
		expect(text).toMatch(/not directly comparable/);
	});
});
