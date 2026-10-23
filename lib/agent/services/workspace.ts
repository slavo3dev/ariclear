// lib/agent/services/workspace.ts
// SERVER ONLY. Business workspace context for Ari Agent: the account's plan,
// its tracked websites and the latest scan of each.
//
// Today a "business" is the account plus its tracked websites (user_websites).
// A business profile (name, category, locations, competitors) is PROPOSED in
// docs/architecture/TARGET-ARCHITECTURE.md and does not exist yet; this
// service says so instead of guessing.

import { getEntitlements } from '@/lib/entitlements.server';
import { getTierLabel } from '@/lib/plans';
import { LEGACY_SCORING_VERSION } from '@/lib/scoring/types';
import { listScans, ServiceError, type ScanListItem, type UserScope } from './scans';

export type Workspace = {
	plan: {
		name: string;
		isPaid: boolean;
		isExpired: boolean;
		expiresAt: string | null;
		websitesLimit: number;
		canScan: boolean;
		canAddSite: boolean;
		paidFeatures: string[];
	};
	websites: Array<{ domain: string; latestScan: ScanListItem | null }>;
	recentScanCount: number;
	notAvailableYet: string[];
};

/** Everything the agent needs to know about the account, in one read. */
export async function getWorkspace(scope: UserScope): Promise<Workspace> {
	let ent;
	try {
		ent = await getEntitlements(scope.userId);
	} catch {
		throw new ServiceError('unavailable', 'Could not load your plan right now.');
	}
	const recent = await listScans(scope, { limit: 50 });

	const latestByDomain = new Map<string, ScanListItem>();
	for (const s of recent) if (!latestByDomain.has(s.domain)) latestByDomain.set(s.domain, s);
	// Tracked sites first, then any site that only appears in scan history.
	const domains = [...new Set([...ent.domains, ...latestByDomain.keys()])];

	return {
		plan: {
			name: ent.isExpired ? `${getTierLabel('free')} (paid plan ended)` : getTierLabel(ent.tier, ent.websitesLimit),
			isPaid: ent.isPaid,
			isExpired: ent.isExpired,
			expiresAt: ent.expiresAt,
			websitesLimit: ent.websitesLimit,
			canScan: ent.canScan,
			canAddSite: ent.canAddSite,
			paidFeatures: Object.entries(ent.features)
				.filter(([, on]) => on)
				.map(([k]) => k),
		},
		websites: domains.map((domain) => ({ domain, latestScan: latestByDomain.get(domain) ?? null })),
		recentScanCount: recent.length,
		notAvailableYet: [
			'AI visibility measurement (whether AI search engines mention or cite the business)',
			'competitor comparison',
			'business profile: category, locations, opening hours',
			'monitoring and alerts set up from chat',
		],
	};
}

/** A short plain-text summary of the workspace for the system prompt. */
export function workspaceSummary(w: Workspace): string {
	const lines = [
		`Plan: ${w.plan.name}${w.plan.expiresAt && w.plan.isPaid ? ` (until ${w.plan.expiresAt.slice(0, 10)})` : ''}. Website slots: ${w.websites.length}/${w.plan.websitesLimit}. Can run a scan now: ${w.plan.canScan ? 'yes' : 'no'}.`,
	];
	if (w.websites.length === 0) {
		lines.push('Websites: none scanned yet.');
	} else {
		lines.push('Websites (latest scan):');
		for (const site of w.websites.slice(0, 20)) {
			const s = site.latestScan;
			lines.push(
				s
					? `- ${site.domain}: scan ${s.scanId} on ${s.createdAt.slice(0, 10)}, scoring v${s.scoringVersion}${s.scoringVersion === LEGACY_SCORING_VERSION ? ' (legacy)' : ''}, overall ${s.overall}, human ${s.human}, AI ${s.ai}`
					: `- ${site.domain}: no saved scan`,
			);
		}
		const versions = new Set(w.websites.flatMap((x) => (x.latestScan ? [x.latestScan.scoringVersion] : [])));
		if (versions.size > 1) {
			lines.push(
				'Note: these latest scans use different scoring methods. Their scores are not directly comparable: do not rank or average them; suggest a new scan for legacy sites.',
			);
		}
	}
	return lines.join('\n');
}
