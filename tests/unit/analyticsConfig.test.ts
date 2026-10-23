// Google Analytics loads only for production builds on the production host
// (Phase 02.3): no development, preview or localhost traffic.
import { describe, expect, it } from 'vitest';
import { analyticsId, LOCAL_HOST_PATTERN, localOptOutScript } from '@/lib/analyticsConfig';

const ID = 'G-ABC123XYZ';

describe('analyticsId', () => {
	it('is on for a production build (Vercel production or no Vercel)', () => {
		expect(analyticsId({ gaId: ID, nodeEnv: 'production', vercelEnv: 'production' })).toBe(ID);
		expect(analyticsId({ gaId: ID, nodeEnv: 'production' })).toBe(ID);
	});

	it('is off in development, tests and Vercel previews', () => {
		expect(analyticsId({ gaId: ID, nodeEnv: 'development' })).toBeNull();
		expect(analyticsId({ gaId: ID, nodeEnv: 'test' })).toBeNull();
		expect(analyticsId({ gaId: ID, nodeEnv: 'production', vercelEnv: 'preview' })).toBeNull();
		expect(analyticsId({ gaId: ID, nodeEnv: 'production', vercelEnv: 'development' })).toBeNull();
	});

	it('is off without an id or with a malformed one (never interpolated into the page)', () => {
		expect(analyticsId({ nodeEnv: 'production' })).toBeNull();
		expect(analyticsId({ gaId: 'G-1";alert(1)//', nodeEnv: 'production' })).toBeNull();
		expect(analyticsId({ gaId: 'UA-123', nodeEnv: 'production' })).toBeNull();
	});
});

describe('local opt-out', () => {
	const re = new RegExp(LOCAL_HOST_PATTERN);
	it('matches local hosts only', () => {
		for (const h of ['localhost', '127.0.0.1', '[::1]', '0.0.0.0', 'mac.local']) expect(re.test(h)).toBe(true);
		for (const h of ['ariclear.com', 'www.ariclear.com', 'localhost.example.com']) expect(re.test(h)).toBe(false);
	});

	it('sets GA’s opt-out flag for that id on a local host', () => {
		const w: Record<string, unknown> = {};
		new Function('location', 'window', localOptOutScript(ID))({ hostname: 'localhost' }, w);
		expect(w[`ga-disable-${ID}`]).toBe(true);
		const prod: Record<string, unknown> = {};
		new Function('location', 'window', localOptOutScript(ID))({ hostname: 'ariclear.com' }, prod);
		expect(prod).toEqual({});
	});
});
