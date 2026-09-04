import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dns/promises', () => ({
	lookup: vi.fn(async (host: string) => {
		const table: Record<string, string[]> = {
			'public.example': ['93.184.216.34'],
			'internal.example': ['10.0.0.5'],
			'mixed.example': ['93.184.216.34', '127.0.0.1'],
		};
		const ips = table[host];
		if (!ips) throw new Error('ENOTFOUND');
		return ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
	}),
}));

const { assertPublicHttpUrl, safeFetch, UnsafeUrlError } = await import('@/lib/security/safeFetch');

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('assertPublicHttpUrl', () => {
	it.each([
		['ftp://public.example/', 'scheme'],
		['javascript:alert(1)', 'scheme'],
		['http://user:pass@public.example/', 'credentials'],
		['http://public.example:8080/', 'port'],
		['http://localhost/', 'localhost'],
		['http://app.localhost/', 'localhost'],
		['http://127.0.0.1/', 'loopback'],
		['http://10.1.2.3/', 'private'],
		['http://172.16.0.1/', 'private'],
		['http://192.168.1.1/', 'private'],
		['http://169.254.169.254/latest/meta-data', 'cloud metadata'],
		['http://100.64.0.1/', 'CGNAT'],
		['http://192.88.99.1/', '6to4 relay'],
		['http://[::1]/', 'IPv6 loopback'],
		['http://[fd00::1]/', 'IPv6 ULA'],
		['http://[fe80::1]/', 'IPv6 link-local'],
		['http://[fec0::1]/', 'IPv6 site-local'],
		['http://[::ffff:127.0.0.1]/', 'IPv4-mapped'],
		['http://[64:ff9b::a00:1]/', 'NAT64'],
		['http://[2002:a00:1::1]/', '6to4'],
		['http://[2001:0:4136:e378::1]/', 'Teredo'],
		['http://[2001:db8::1]/', 'documentation'],
		['http://internal.example/', 'DNS to private'],
		['http://mixed.example/', 'any private address'],
		['http://nope.example/', 'unresolvable'],
	])('refuses %s (%s)', async (url) => {
		await expect(assertPublicHttpUrl(url)).rejects.toBeInstanceOf(UnsafeUrlError);
	});

	it.each(['https://public.example/', 'http://93.184.216.34/', 'https://192.0.64.10/', 'http://[2606:4700::1111]/'])(
		'allows public %s',
		async (url) => {
			await expect(assertPublicHttpUrl(url)).resolves.toBeInstanceOf(URL);
		},
	);
});

describe('safeFetch', () => {
	it('re-checks every redirect hop and refuses a redirect to a private address', async () => {
		const fetchMock = vi.fn(async () =>
			new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }),
		);
		vi.stubGlobal('fetch', fetchMock);
		await expect(safeFetch('https://public.example/')).rejects.toBeInstanceOf(UnsafeUrlError);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('stops after the redirect limit', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(null, { status: 301, headers: { location: 'https://public.example/next' } })),
		);
		await expect(safeFetch('https://public.example/', { maxRedirects: 2 })).rejects.toThrow('Too many redirects');
	});

	it('truncates bodies over maxBytes', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(5000), { status: 200 })));
		const res = await safeFetch('https://public.example/', { maxBytes: 1000 });
		expect(res.ok).toBe(true);
		expect(res.body.length).toBeLessThanOrEqual(1000);
	});
});
