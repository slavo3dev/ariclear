// lib/api/sharedGet: identical GETs made together share one request
// (navbar + dashboard reading /api/subscription), and nothing is cached
// after the request settles (Phase 02.3).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openSharedRequests, sharedGet } from '@/lib/api/sharedGet';

afterEach(() => vi.unstubAllGlobals());

function stubFetch(body: unknown, status = 200) {
	const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
	vi.stubGlobal('fetch', fn);
	return fn;
}

describe('sharedGet', () => {
	it('makes one request for concurrent identical calls, and both callers get the data', async () => {
		const fetchFn = stubFetch({ tier: 'pro' });
		const [a, b] = await Promise.all([sharedGet('/api/subscription'), sharedGet('/api/subscription')]);
		expect(fetchFn).toHaveBeenCalledTimes(1);
		expect(a).toEqual({ ok: true, status: 200, data: { tier: 'pro' } });
		expect(b).toEqual(a);
		expect(openSharedRequests()).toBe(0);
	});

	it('fetches again after the first request settled (no stale cache)', async () => {
		const fetchFn = stubFetch({ tier: 'free' });
		await sharedGet('/api/subscription');
		await sharedGet('/api/subscription');
		expect(fetchFn).toHaveBeenCalledTimes(2);
	});

	it('different URLs are separate requests; errors reach every caller and are not kept', async () => {
		const fetchFn = stubFetch({ error: 'no' }, 500);
		const [a, b] = await Promise.all([sharedGet('/api/a'), sharedGet('/api/b')]);
		expect(fetchFn).toHaveBeenCalledTimes(2);
		expect(a.ok).toBe(false);
		expect(b.status).toBe(500);
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
		await expect(sharedGet('/api/a')).rejects.toThrow('offline');
		expect(openSharedRequests()).toBe(0);
	});
});
