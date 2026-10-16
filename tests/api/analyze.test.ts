// POST /api/analyze: auth, scan limits, daily caps and the two-model cap.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, jsonRequest, newUserId, type FakeUser } from '../helpers/supabase';
import { resolveEntitlements } from '@/lib/entitlements';

let currentUser: FakeUser = null;
let currentEnt = resolveEntitlements(null, []);

vi.mock('@/lib/supabase/auth/server', () => ({
	supabaseAriClearServer: vi.fn(async () => fakeSupabase(currentUser)),
}));
vi.mock('@/lib/entitlements.server', () => ({
	getEntitlements: vi.fn(async () => currentEnt),
	recordScan: vi.fn(async () => ({ status: 'ok', scanId: 'scan-1' })),
	EntitlementsUnavailableError: class extends Error {},
}));
vi.mock('@/lib/analysis/runScan', async (orig) => {
	const real = await orig<typeof import('@/lib/analysis/runScan')>();
	return {
		...real,
		runScan: vi.fn(async () => {
			const scores = { human: 50, ai: 60, overall: 55, technical: 80 };
			return { analysis: { scoringVersion: 2, scores }, scores, row: {} };
		}),
	};
});

const { POST } = await import('@/app/api/analyze/route');
const { runScan } = await import('@/lib/analysis/runScan');
const entServer = await import('@/lib/entitlements.server');

const FUTURE = '2099-01-01T00:00:00Z';
const call = (url = 'https://example.com') => POST(jsonRequest('http://localhost/api/analyze', { url }));

beforeEach(() => {
	for (const k of Object.keys(process.env)) if (k.startsWith('AI_')) delete process.env[k];
	currentUser = { id: newUserId() };
	currentEnt = resolveEntitlements(null, []);
});

describe('POST /api/analyze', () => {
	it('401 without a session, before any model call', async () => {
		currentUser = null;
		const res = await call();
		expect(res.status).toBe(401);
		expect(runScan).not.toHaveBeenCalled();
	});

	it('400 for a non-http URL', async () => {
		expect((await call('ftp://example.com')).status).toBe(400);
	});

	it('403 when the free scan is used, before any model call', async () => {
		currentEnt = resolveEntitlements(
			{ tier: 'free', websites_limit: null, plan_expires_at: null, is_comp: false, scans_used_total: 1 },
			['example.com'],
		);
		const res = await call();
		expect(res.status).toBe(403);
		expect((await res.json()).errorCode).toBe('FREE_SCAN_USED');
		expect(runScan).not.toHaveBeenCalled();
	});

	it('503 and no model call when the rate-limit store is unavailable (fail closed)', async () => {
		vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
		vi.stubEnv('SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY', '');
		vi.stubEnv('NODE_ENV', 'production');
		try {
			const res = await call();
			expect(res.status).toBe(503);
			expect((await res.json()).error).not.toMatch(/store|redis|supabase/i);
			expect(runScan).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('returns the report and scan id on success', async () => {
		const res = await call();
		expect(res.status).toBe(200);
		// Only the id, the methodology version and the computed scores go back.
		expect(await res.json()).toEqual({
			scanId: 'scan-1',
			scoringVersion: 2,
			scores: { human: 50, ai: 60, overall: 55, technical: 80 },
		});
	});

	it('enforces the daily scan cap (AI_SCANS_PER_DAY)', async () => {
		process.env.AI_SCANS_PER_DAY = '2';
		currentEnt = resolveEntitlements(
			{ tier: 'pro', websites_limit: null, plan_expires_at: FUTURE, is_comp: false, scans_used_total: 0 },
			[],
		);
		expect((await call()).status).toBe(200);
		expect((await call()).status).toBe(200);
		const third = await call();
		expect(third.status).toBe(429);
		expect((await third.json()).error).toMatch(/daily scan limit/);
	});

	it('Legion: two-model until the daily cap, then GPT alone (never refused)', async () => {
		process.env.AI_TWO_MODEL_SCANS_PER_DAY = '1';
		currentEnt = resolveEntitlements(
			{ tier: 'pro', websites_limit: 10, plan_expires_at: FUTURE, is_comp: false, scans_used_total: 0 },
			[],
		);
		await call();
		await call();
		expect(vi.mocked(runScan).mock.calls.map((c) => c[1]?.twoModel)).toEqual([true, false]);
	});

	it('409 when record_scan refuses and no plan denial explains it', async () => {
		vi.mocked(entServer.recordScan).mockResolvedValueOnce({ status: 'scan_limit' } as never);
		expect((await call()).status).toBe(409);
	});

	it('500 with a generic message on unexpected errors (no internals leaked)', async () => {
		vi.mocked(runScan).mockRejectedValueOnce(new Error('secret internal detail'));
		const res = await call();
		expect(res.status).toBe(500);
		expect(JSON.stringify(await res.json())).not.toContain('secret internal detail');
	});
});
