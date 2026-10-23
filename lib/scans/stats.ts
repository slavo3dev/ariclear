// lib/scans/stats.ts
// Account statistics for /history (GET /api/scans/stats). The average score
// uses only scans of the current scoring method: scores from different
// methods are not comparable (lib/scoring/types scoresComparable), so mixing
// them would give a misleading number. Older scans are counted and named.

import { scoringVersionOf, type ScanRowLike } from '@/lib/report/canonical';
import { SCORING_VERSION } from '@/lib/scoring/types';

type StatsRow = ScanRowLike & { domain: string; created_at: string; overall_score: number; issues?: unknown };

export type ScanStats = {
	totalScans: number;
	/** Mean overall score of current-method scans; null when there are none. */
	averageScore: number | null;
	/** Which scans the average covers. */
	averageBasis: { scoringVersion: number; scans: number; excludedOlderMethod: number };
	uniqueDomains: number;
	totalIssues: number;
	recentScans: number;
	scoreDistribution: { excellent: number; good: number; needsImprovement: number };
};

export function scanStats(scans: StatsRow[], now = new Date()): ScanStats {
	const current = scans.filter((s) => scoringVersionOf(s) === SCORING_VERSION);
	const weekAgo = new Date(now);
	weekAgo.setDate(weekAgo.getDate() - 7);
	return {
		totalScans: scans.length,
		averageScore: current.length
			? Math.round(current.reduce((a, s) => a + (s.overall_score ?? 0), 0) / current.length)
			: null,
		averageBasis: {
			scoringVersion: SCORING_VERSION,
			scans: current.length,
			excludedOlderMethod: scans.length - current.length,
		},
		uniqueDomains: new Set(scans.map((s) => s.domain)).size,
		totalIssues: scans.reduce((a, s) => a + (Array.isArray(s.issues) ? s.issues.length : 0), 0),
		recentScans: scans.filter((s) => new Date(s.created_at) > weekAgo).length,
		scoreDistribution: {
			excellent: scans.filter((s) => s.overall_score >= 90).length,
			good: scans.filter((s) => s.overall_score >= 70 && s.overall_score < 90).length,
			needsImprovement: scans.filter((s) => s.overall_score < 70).length,
		},
	};
}

/**
 * Columns for list views that need only the scores, dates and issue counts
 * (dashboard, brand page suggestions): `GET /api/scans?view=summary`. Leaves
 * out the long report text and the `analysis` breakdown. `issues` stays:
 * the dashboard counts open issues and older v2 rows are recognised by their
 * categorised issues (scoringVersionOf).
 */
export const SCAN_SUMMARY_COLUMNS =
	'id, domain, url, created_at, overall_score, human_score, ai_score, technical_score, issues, checklist, scoring_version';
