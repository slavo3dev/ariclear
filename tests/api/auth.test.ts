// Auth routes and the proxy: session checks, validation, rate limits and
// error hygiene.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { fakeSupabase, jsonRequest, newUserId, type FakeUser } from '../helpers/supabase';

let client = fakeSupabase(null);

vi.mock('@/lib/supabase/auth/server', () => ({
	supabaseAriClearServer: vi.fn(async () => client),
}));
let proxyUser: FakeUser = null;
vi.mock('@supabase/ssr', () => ({
	createServerClient: vi.fn(() => fakeSupabase(proxyUser)),
}));

const updatePassword = (await import('@/app/api/auth/update-password/route')).POST;
const brand = (await import('@/app/api/brand-awareness/analyze/route')).POST;
const { proxy } = await import('@/proxy');

const pw = (password: unknown, ip = '203.0.113.7') =>
	updatePassword(jsonRequest('http://localhost/api/auth/update-password', { password }, { 'x-real-ip': ip }));

beforeEach(() => {
	client = fakeSupabase({ id: newUserId() });
	proxyUser = null;
});

describe('POST /api/auth/update-password', () => {
	it('401 without a recovery session', async () => {
		client = fakeSupabase(null);
		expect((await pw('long-enough-pw')).status).toBe(401);
	});

	it('400 for a missing or too-short password, without calling Supabase', async () => {
		expect((await pw(undefined)).status).toBe(400);
		expect((await pw('123')).status).toBe(400);
		expect(client.auth.updateUser).not.toHaveBeenCalled();
	});

	it('400 for a malformed body instead of a crash', async () => {
		const res = await updatePassword(
			new Request('http://localhost/api/auth/update-password', { method: 'POST', body: '{not json' }),
		);
		expect(res.status).toBe(400);
	});

	it('never returns Supabase error text', async () => {
		client.auth.updateUser.mockResolvedValueOnce({
			data: {},
			error: { status: 500, code: 'unexpected_failure', message: 'db host 10.0.0.3 refused' },
		} as never);
		const res = await pw('long-enough-pw');
		expect(res.status).toBe(400);
		expect(JSON.stringify(await res.json())).not.toContain('10.0.0.3');
	});

	it('rate limits repeated attempts per user (5 per hour)', async () => {
		const statuses = [];
		for (let i = 0; i < 6; i++) statuses.push((await pw('long-enough-pw', `198.51.100.${i}`)).status);
		expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
		expect(statuses[5]).toBe(429);
	});
});

describe('POST /api/brand-awareness/analyze', () => {
	it('401 without a session', async () => {
		client = fakeSupabase(null);
		const res = await brand(jsonRequest('http://localhost/api/brand-awareness/analyze', {}));
		expect(res.status).toBe(401);
	});
});

describe('proxy (auth gate)', () => {
	const req = (path: string, cookie = '') =>
		new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie } : {} });

	it('lets signed-out visitors see the home page without an auth call', async () => {
		const res = await proxy(req('/'));
		expect(res.headers.get('location')).toBeNull();
	});

	it('sends signed-in visitors of / to the dashboard', async () => {
		proxyUser = { id: newUserId() };
		const res = await proxy(req('/', 'sb-x-auth-token=1'));
		expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard');
	});

	it('ignores an off-site ?next= (open redirect)', async () => {
		proxyUser = { id: newUserId() };
		const res = await proxy(req('/?next=//evil.example', 'sb-x-auth-token=1'));
		expect(new URL(res.headers.get('location')!).host).toBe('localhost');
	});

	it('redirects signed-out page requests to sign-in with ?next=', async () => {
		const res = await proxy(req('/dashboard'));
		const to = new URL(res.headers.get('location')!);
		expect(to.pathname).toBe('/');
		expect(to.searchParams.get('next')).toBe('/dashboard');
	});

	it('answers signed-out API requests with 401 JSON', async () => {
		const res = await proxy(req('/api/subscription'));
		expect(res.status).toBe(401);
	});
});
