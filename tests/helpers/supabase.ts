// tests/helpers/supabase.ts
// A minimal stand-in for the Supabase server client used by route handlers.

import { vi } from 'vitest';

export type FakeUser = { id: string; email?: string } | null;

export function fakeSupabase(user: FakeUser, extra: Record<string, unknown> = {}) {
	return {
		auth: {
			getUser: vi.fn(async () => ({ data: { user }, error: null })),
			updateUser: vi.fn(async () => ({ data: {}, error: null })),
		},
		...extra,
	};
}

export function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}) {
	return new Request(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body),
	});
}

let n = 0;
/** A fresh user id per test, so in-memory rate limits never leak between tests. */
export function newUserId(): string {
	n += 1;
	return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}
