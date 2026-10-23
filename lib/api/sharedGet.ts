// lib/api/sharedGet.ts
// BROWSER. One network request for identical GETs made at the same moment
// (e.g. the navbar and the dashboard both reading /api/subscription when a
// page mounts). Only in-flight requests are shared: once a request settles,
// the next call fetches again, so data is never served stale and no cache
// needs invalidating. No dependency, no global state beyond the open calls.

export type SharedResult<T> = { ok: boolean; status: number; data: T | null };

const inflight = new Map<string, Promise<SharedResult<unknown>>>();

export function sharedGet<T>(url: string): Promise<SharedResult<T>> {
	const open = inflight.get(url);
	if (open) return open as Promise<SharedResult<T>>;
	const p = (async (): Promise<SharedResult<unknown>> => {
		try {
			const res = await fetch(url, { cache: 'no-store' });
			const data = await res.json().catch(() => null);
			return { ok: res.ok, status: res.status, data };
		} finally {
			inflight.delete(url);
		}
	})();
	inflight.set(url, p);
	return p as Promise<SharedResult<T>>;
}

/** Test helper: how many requests are open. */
export const openSharedRequests = () => inflight.size;
