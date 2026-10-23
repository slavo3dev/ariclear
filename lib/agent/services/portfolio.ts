// lib/agent/services/portfolio.ts
// SERVER ONLY. Every website of the account with its latest saved scan, for
// questions about "all my websites" (Phase 02.3). Numbers come only from the
// saved scans; nothing is ranked or averaged here. When the latest scans use
// different scoring methods, `mixedVersions` is true and the result says the
// scores are not directly comparable.

import { LEGACY_SCORING_VERSION, SCORING_VERSION } from '@/lib/scoring/types';
import type { PortfolioCard } from '../types';
import type { UserScope } from './scans';
import { getWorkspace } from './workspace';

export type Portfolio = {
	card: PortfolioCard;
	note: string;
	legacyDomains: string[];
};

export const MIXED_VERSIONS_NOTE =
	'The latest scans of these websites use different scoring methods, so their scores are not directly comparable. Do not rank, average or compare them as if they were; compare findings instead, and suggest a new scan for websites on the legacy method.';

/** Websites and their latest scans, in the account's order (tracked sites first). */
export async function getPortfolio(scope: UserScope): Promise<Portfolio> {
	const w = await getWorkspace(scope);
	const sites: PortfolioCard['sites'] = w.websites.map(({ domain, latestScan: s }) => ({
		domain,
		scanId: s?.scanId ?? null,
		createdAt: s?.createdAt ?? null,
		scoringVersion: s?.scoringVersion ?? null,
		human: s?.human ?? null,
		ai: s?.ai ?? null,
		technical: s?.technical ?? null,
		overall: s?.overall ?? null,
		openIssues: s ? s.openIssues : null,
	}));
	const versions = new Set(sites.map((s) => s.scoringVersion).filter((v): v is number => v !== null));
	const mixedVersions = versions.size > 1;
	const legacyDomains = sites.filter((s) => s.scoringVersion === LEGACY_SCORING_VERSION).map((s) => s.domain);

	let note: string;
	if (sites.length === 0) note = 'No websites yet. Suggest a first scan.';
	else if (mixedVersions) note = MIXED_VERSIONS_NOTE;
	else if (legacyDomains.length > 0)
		note = `All latest scans use the legacy scoring method (v${LEGACY_SCORING_VERSION}); a new scan uses the current method (v${SCORING_VERSION}) with a per-criterion breakdown.`;
	else note = 'All latest scans use the same scoring method, so their scores can be compared.';

	return { card: { kind: 'portfolio', mixedVersions, sites }, note, legacyDomains };
}
