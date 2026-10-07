// rateLimit({ failClosed: true }): AI-spending endpoints refuse rather than
// fall back to a per-instance memory window when the shared store is down
// (or missing in production). Default callers keep the soft fallback.
import { afterEach, describe, expect, it, vi } from 'vitest';

let rpcFails = true;
vi.mock('@/lib/supabase/admin', () => ({
	supabaseAriClearAdmin: () => ({
		rpc: async () =>
			rpcFails
				? { data: null, error: { code: '08006', message: 'connection failure' } }
				: { data: [{ allowed: true, retry_after_seconds: 0 }], error: null },
	}),
}));

const { rateLimit, rateLimitAll, FAIL_CLOSED_RETRY_SEC } = await import('@/lib/security/rateLimit');

const key = () => `t:${Math.random()}`;

afterEach(() => {
	vi.unstubAllEnvs();
	rpcFails = true;
});

describe('rateLimit failClosed', () => {
	it('refuses when the shared store errors, and says the store is unavailable', async () => {
		vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
		vi.stubEnv('SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY', 'test-only');
		vi.stubEnv('NEXT_PUBLIC_SUPABASE_ARI_CLEAR_URL', 'http://127.0.0.1:1');
		expect(await rateLimit(key(), 5, 60_000, { failClosed: true })).toEqual({
			ok: false,
			retryAfterSec: FAIL_CLOSED_RETRY_SEC,
			storeUnavailable: true,
		});
		// Default: soft fallback to the in-memory window.
		expect((await rateLimit(key(), 5, 60_000)).ok).toBe(true);
	});

	it('uses the shared store when it works', async () => {
		vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
		vi.stubEnv('SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY', 'test-only');
		vi.stubEnv('NEXT_PUBLIC_SUPABASE_ARI_CLEAR_URL', 'http://127.0.0.1:1');
		rpcFails = false;
		expect(await rateLimit(key(), 5, 60_000, { failClosed: true })).toEqual({ ok: true, retryAfterSec: 0 });
	});

	it('refuses in production when there is no shared store at all', async () => {
		vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
		vi.stubEnv('SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY', '');
		vi.stubEnv('NODE_ENV', 'production');
		expect((await rateLimit(key(), 5, 60_000, { failClosed: true })).storeUnavailable).toBe(true);
		expect((await rateLimit(key(), 5, 60_000)).ok).toBe(true);
		vi.stubEnv('NODE_ENV', 'test');
		expect((await rateLimit(key(), 5, 60_000, { failClosed: true })).ok).toBe(true);
	});

	it('rateLimitAll reports storeUnavailable from any window', async () => {
		vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
		vi.stubEnv('SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY', 'test-only');
		vi.stubEnv('NEXT_PUBLIC_SUPABASE_ARI_CLEAR_URL', 'http://127.0.0.1:1');
		const r = await rateLimitAll(
			[
				[key(), 5, 60_000],
				[key(), 50, 86_400_000],
			],
			{ failClosed: true },
		);
		expect(r).toEqual({ ok: false, retryAfterSec: FAIL_CLOSED_RETRY_SEC, storeUnavailable: true });
	});
});
