import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('GA4 events (lib/analytics)', () => {
	it('sends typed events through gtag and never the raw Stripe session id', async () => {
		const calls: unknown[][] = [];
		const store = new Map<string, string>();
		vi.stubGlobal('window', {
			gtag: (...a: unknown[]) => calls.push(a),
			sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
		});
		const { track, trackPurchaseOnce } = await import('@/lib/analytics');
		track('sign_up', { method: 'email' });
		expect(calls.at(-1)).toEqual(['event', 'sign_up', { method: 'email' }]);

		await trackPurchaseOnce('starter', 'cs_test_secret');
		await trackPurchaseOnce('starter', 'cs_test_secret');
		const purchases = calls.filter((c) => c[1] === 'purchase');
		expect(purchases).toHaveLength(1);
		expect(JSON.stringify(calls)).not.toContain('cs_test_secret');
	});
});
