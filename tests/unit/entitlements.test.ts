import { describe, expect, it } from 'vitest';
import {
	claimScanLimits,
	featureDenial,
	FREE_LIMITS,
	hasTwoModelScan,
	isLegion,
	PAID_PLANS,
	resolveEntitlements,
	scanDenial,
	type SubscriptionRow,
} from '@/lib/entitlements';

const NOW = new Date('2026-12-03T12:00:00Z');
const FUTURE = '2027-03-01T00:00:00Z';
const PAST = '2026-11-01T00:00:00Z';

function row(p: Partial<SubscriptionRow>): SubscriptionRow {
	return { tier: 'free', websites_limit: null, plan_expires_at: null, is_comp: false, scans_used_total: 0, ...p };
}

describe('resolveEntitlements', () => {
	it('free account: 1 site, 1 lifetime scan, no paid features', () => {
		const e = resolveEntitlements(row({}), [], NOW);
		expect(e.tier).toBe('free');
		expect(e.isPaid).toBe(false);
		expect(e.websitesLimit).toBe(FREE_LIMITS.websites);
		expect(e.lifetimeScansLimit).toBe(FREE_LIMITS.lifetimeScans);
		expect(e.canScan).toBe(true);
		expect(Object.values(e.features).every((v) => v === false)).toBe(true);
	});

	it('missing row is treated as free', () => {
		expect(resolveEntitlements(null, [], NOW).tier).toBe('free');
	});

	it('active Gladiator: paid features, unlimited scans, 1 site', () => {
		const e = resolveEntitlements(row({ tier: 'starter', plan_expires_at: FUTURE, scans_used_total: 40 }), ['a.com'], NOW);
		expect(e.isPaid).toBe(true);
		expect(e.lifetimeScansLimit).toBeNull();
		expect(e.websitesLimit).toBe(PAID_PLANS.starter.websites);
		expect(e.features.pdf).toBe(true);
		expect(e.canScan).toBe(true);
		expect(e.canAddSite).toBe(false);
	});

	it('expired plan falls back to free and is flagged expired', () => {
		const e = resolveEntitlements(row({ tier: 'pro', plan_expires_at: PAST, scans_used_total: 9 }), ['a.com'], NOW);
		expect(e.tier).toBe('free');
		expect(e.isExpired).toBe(true);
		expect(e.canScan).toBe(false);
	});

	it('comp account with no end date never expires', () => {
		const e = resolveEntitlements(row({ tier: 'pro', is_comp: true }), [], NOW);
		expect(e.isPaid).toBe(true);
		expect(e.isComp).toBe(true);
	});

	it('a custom websites_limit (Legion) is honoured', () => {
		const e = resolveEntitlements(row({ tier: 'pro', plan_expires_at: FUTURE, websites_limit: 20 }), [], NOW);
		expect(e.websitesLimit).toBe(20);
		expect(isLegion(e.tier, e.websitesLimit)).toBe(true);
		expect(hasTwoModelScan(e)).toBe(true);
	});

	it('Centurion is not Legion and gets no two-model scan', () => {
		const e = resolveEntitlements(row({ tier: 'pro', plan_expires_at: FUTURE }), [], NOW);
		expect(isLegion(e.tier, e.websitesLimit)).toBe(false);
		expect(hasTwoModelScan(e)).toBe(false);
	});
});

describe('scanDenial (scan limits)', () => {
	it('allows the first free scan', () => {
		expect(scanDenial(resolveEntitlements(row({}), [], NOW), 'a.com')).toBeNull();
	});

	it('refuses a second free scan', () => {
		const e = resolveEntitlements(row({ scans_used_total: 1 }), ['a.com'], NOW);
		expect(scanDenial(e, 'a.com')?.errorCode).toBe('FREE_SCAN_USED');
	});

	it('says PLAN_EXPIRED to a lapsed customer', () => {
		const e = resolveEntitlements(row({ tier: 'starter', plan_expires_at: PAST, scans_used_total: 3 }), ['a.com'], NOW);
		expect(scanDenial(e, 'a.com')?.errorCode).toBe('PLAN_EXPIRED');
	});

	it('refuses a new site when all slots are used, allows re-scans', () => {
		const e = resolveEntitlements(row({ tier: 'starter', plan_expires_at: FUTURE }), ['a.com'], NOW);
		expect(scanDenial(e, 'b.com')?.errorCode).toBe('SCAN_LIMIT_REACHED');
		expect(scanDenial(e, 'a.com')).toBeNull();
	});
});

describe('featureDenial and claim limits', () => {
	it('gates paid features for free users only', () => {
		const free = resolveEntitlements(row({}), [], NOW);
		const paid = resolveEntitlements(row({ tier: 'starter', plan_expires_at: FUTURE }), [], NOW);
		expect(featureDenial(free, 'pdf')?.errorCode).toBe('UPGRADE_REQUIRED');
		expect(featureDenial(paid, 'pdf')).toBeNull();
	});

	it('passes the plan limits to record_scan()', () => {
		const e = resolveEntitlements(row({ tier: 'pro', plan_expires_at: FUTURE }), [], NOW);
		expect(claimScanLimits(e)).toEqual({ p_max_sites: 3, p_max_lifetime_scans: null });
	});
});
