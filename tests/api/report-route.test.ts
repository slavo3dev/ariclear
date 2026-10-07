// GET /api/scans/[id]/report: sign-in, the paid `pdf` feature, ownership,
// the canonical report, and live technical checks for legacy scans.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { fakeSupabase, newUserId, type FakeUser } from '../helpers/supabase';
import { fakeDb, type FakeDb } from '../helpers/fakeDb';
import { resolveEntitlements } from '@/lib/entitlements';
import type { CanonicalReport } from '@/lib/report/canonical';
import { legacyRow, v2Row } from '../fixtures/reports/rows';

let currentUser: FakeUser = null;
let db: FakeDb = fakeDb();
const PAID = resolveEntitlements(
	{ tier: 'starter', websites_limit: null, plan_expires_at: '2099-01-01T00:00:00Z', is_comp: false, scans_used_total: 1 },
	['ariclear.com'],
);
const FREE = resolveEntitlements(null, []);
let currentEnt = PAID;

vi.mock('@/lib/supabase/auth/server', () => ({
	supabaseAriClearServer: vi.fn(async () => fakeSupabase(currentUser, { from: db.from })),
}));
vi.mock('@/lib/entitlements.server', () => ({
	getEntitlements: vi.fn(async () => currentEnt),
}));
vi.mock('@/lib/report/liveTechnical', () => ({
	liveTechnicalFor: vi.fn(async () => ({
		score: 66,
		checks: [{ id: 'https', group: 'Crawlability', label: 'Served over HTTPS', status: 'pass', impact: 'medium', detail: 'ok' }],
	})),
}));

const { GET } = await import('@/app/api/scans/[id]/report/route');
const { liveTechnicalFor } = await import('@/lib/report/liveTechnical');

const call = (id: string) =>
	GET(new NextRequest(`http://localhost/api/scans/${id}/report`), { params: Promise.resolve({ id }) });

beforeEach(() => {
	currentUser = { id: newUserId() };
	currentEnt = PAID;
	db = fakeDb({
		scans: [
			{ ...legacyRow, user_id: currentUser.id },
			{ ...v2Row, user_id: currentUser.id },
			{ ...legacyRow, id: '55555555-5555-4555-8555-555555555555', user_id: 'someone-else' },
		],
	});
});

describe('GET /api/scans/[id]/report', () => {
	it('401 without a session', async () => {
		currentUser = null;
		expect((await call(legacyRow.id as string)).status).toBe(401);
	});

	it('403 UPGRADE_REQUIRED on the free plan, before reading the scan', async () => {
		currentEnt = FREE;
		const res = await call(legacyRow.id as string);
		expect(res.status).toBe(403);
		expect((await res.json()).errorCode).toBe('UPGRADE_REQUIRED');
		expect(liveTechnicalFor).not.toHaveBeenCalled();
	});

	it("404 for another user's scan, with no live checks run", async () => {
		const res = await call('55555555-5555-4555-8555-555555555555');
		expect(res.status).toBe(404);
		expect(liveTechnicalFor).not.toHaveBeenCalled();
	});

	it('returns the canonical report of a legacy scan with live technical checks attached', async () => {
		const res = await call(legacyRow.id as string);
		expect(res.status).toBe(200);
		const { report } = (await res.json()) as { report: CanonicalReport };
		expect(report.scoring.legacy).toBe(true);
		expect(report.checklist.filter((c) => c.checked)).toHaveLength(2);
		expect(report.technical).toMatchObject({ score: 79, source: 'live' });
		expect(report.technical.checks).toHaveLength(1);
		expect(liveTechnicalFor).toHaveBeenCalledWith(legacyRow.url);
	});

	it('still answers when the live checks fail or time out', async () => {
		vi.mocked(liveTechnicalFor).mockRejectedValueOnce(new Error('internal detail'));
		let res = await call(legacyRow.id as string);
		expect(res.status).toBe(200);
		let body = await res.text();
		expect(body).not.toContain('internal detail');
		expect((JSON.parse(body) as { report: CanonicalReport }).report.technical.checks).toBeNull();

		vi.mocked(liveTechnicalFor).mockResolvedValueOnce(null);
		res = await call(legacyRow.id as string);
		body = await res.text();
		expect((JSON.parse(body) as { report: CanonicalReport }).report.technical.checks).toBeNull();
	});

	it('uses the checks stored with a v2 scan and runs nothing live', async () => {
		const res = await call(v2Row.id as string);
		const { report } = (await res.json()) as { report: CanonicalReport };
		expect(report.technical.source).toBe('scan');
		expect(report.breakdown?.human.length).toBe(6);
		expect(liveTechnicalFor).not.toHaveBeenCalled();
	});
});
