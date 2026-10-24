// lib/agent/services/scans.ts
// SERVER ONLY. Read-only application services over a user's saved scans.
// Used by Ari Agent's tools today and designed to be exposed through an
// authenticated MCP server later (docs/architecture/AGENT-ARCHITECTURE.md).
//
// Authorization: every function takes a UserScope whose `db` is the user's
// own Supabase client (RLS applies) and also filters on user_id, so a scan
// id that belongs to someone else returns nothing. Nothing here writes.
//
// These services only read what a scan already stored. They never run a new
// analysis or invent a measurement. Every report is read through the
// canonical report model (lib/report/canonical), the same one the report
// page and the PDF use.

import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeDomain } from '@/lib/domain';
import {
	canonicalFromScanRow,
	issueCounts,
	scoringVersionOf,
	type CanonicalReport,
	type ReportIssue,
	type ScanRowLike,
} from '@/lib/report/canonical';
import { CATEGORY_LABEL, PILLAR_LABEL } from '@/lib/analysis/taxonomy';
import { scoringLabel, type CriterionScore } from '@/lib/scoring/types';

/** Who is asking, and a database client that can only see their rows. */
export type UserScope = {
	userId: string;
	db: SupabaseClient;
};

/**
 * A failure that is safe to show to the user and to the model.
 * `diag` is for logs only (never shown): a short cause such as
 * 'db_missing_table' or 'db_permission' plus the database error code, so a
 * developer can tell a missing migration from an outage.
 */
export class ServiceError extends Error {
	readonly code: 'not_found' | 'invalid_input' | 'unavailable';
	readonly diag?: string;
	constructor(code: ServiceError['code'], message: string, diag?: string) {
		super(message);
		this.name = 'ServiceError';
		this.code = code;
		this.diag = diag;
	}
}

/**
 * Classify a Supabase/PostgREST error for logs. Only codes, never messages
 * (messages can echo data):
 *   db_missing_table   PGRST205 / 42P01: the table is not there (migration not applied)
 *   db_missing_column  PGRST204 / 42703: a column is not there (migration not applied)
 *   db_permission      42501: grants or RLS refuse the operation
 *   db_unreachable     network/timeout talking to the database
 *   db_error           anything else
 */
export function dbDiag(err: unknown): string {
	const e = (err ?? {}) as { code?: unknown; message?: unknown };
	const code = typeof e.code === 'string' ? e.code : '';
	const kind =
		code === 'PGRST205' || code === '42P01'
			? 'db_missing_table'
			: code === 'PGRST204' || code === '42703'
				? 'db_missing_column'
				: code === '42501'
					? 'db_permission'
					: !code && typeof e.message === 'string' && /fetch failed|ECONNREFUSED|timeout/i.test(e.message)
						? 'db_unreachable'
						: 'db_error';
	return code ? `${kind}:${code}` : kind;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

// ─── Shapes ─────────────────────────────────────────────────────────────────

export type ScanListItem = {
	scanId: string;
	domain: string;
	url: string;
	createdAt: string;
	overall: number;
	human: number;
	ai: number;
	technical: number | null;
	/** Scoring methodology; scores of different versions are not directly comparable. */
	scoringVersion: number;
	/** Issues of this scan not marked done (canonical report). */
	openIssues: number;
};

type ScanRow = ScanRowLike & { id: string };

// `*`: the scoring v2 columns (scoring_version, analysis) may not exist yet
// on a database without migration 20261205000000.
const COLUMNS = '*';

/** Shown to the model when a scan has no stored breakdown. */
export const BREAKDOWN_UNAVAILABLE =
	'Detailed score breakdown unavailable: this scan was scored with the legacy method (v1), which stored only the final scores. Do not invent a breakdown; suggest a new scan for one.';

function listItem(r: ScanRow): ScanListItem {
	return {
		scanId: r.id,
		domain: r.domain,
		url: r.url,
		createdAt: r.created_at,
		overall: r.overall_score ?? 0,
		human: r.human_score,
		ai: r.ai_score,
		technical: r.technical_score ?? null,
		scoringVersion: scoringVersionOf(r),
		openIssues: canonicalFromScanRow(r).issues.filter((i) => !i.done).length,
	};
}

function issueView(i: ReportIssue) {
	return {
		issueId: i.id,
		title: i.title,
		pillar: i.pillar ? PILLAR_LABEL[i.pillar] : null,
		category: i.category ? CATEGORY_LABEL[i.category] : null,
		severity: i.severity,
		impact: i.impact,
		effort: i.effort,
		evidence: i.evidence
			? {
					quote: i.evidence.quote,
					element: i.evidence.element,
					confidence: i.evidence.confidence,
					kind: i.evidence.kind,
					verifiedOnPage: i.evidence.verified,
				}
			: null,
		whyItMatters: i.explanation,
		fix: i.fix,
		// The user's own tick; a new scan verifies the fix.
		markedDone: i.done,
		visualClaimUnverified: i.visualClaim,
	};
}

const criterionView = (c: CriterionScore) => ({
	criterion: c.label,
	earned: c.earned,
	available: c.available,
	method: c.method,
	evidence: c.evidence,
	note: c.note,
	pointsLostBecause: c.gap ?? null,
	howToEarnThem: c.fix ?? null,
	checks: c.checks ?? null,
});

function scoringView(r: CanonicalReport) {
	return { version: r.scoring.version, method: scoringLabel(r.scoring.version) };
}

// ─── Reads ──────────────────────────────────────────────────────────────────

/** The user's scans, newest first. `domain` narrows to one site. */
export async function listScans(
	scope: UserScope,
	opts: { domain?: string | null; limit?: number } = {},
): Promise<ScanListItem[]> {
	const limit = Math.min(Math.max(1, opts.limit ?? 10), 50);
	let q = scope.db
		.from('scans')
		.select(COLUMNS)
		.eq('user_id', scope.userId)
		.order('created_at', { ascending: false })
		.limit(limit);
	if (opts.domain) q = q.eq('domain', normalizeDomain(opts.domain));
	const { data, error } = await q;
	if (error) throw new ServiceError('unavailable', 'Could not load your scans right now.', dbDiag(error));
	return ((data ?? []) as unknown as ScanRow[]).map(listItem);
}

async function loadScan(scope: UserScope, scanId: string): Promise<ScanRow> {
	if (!isUuid(scanId)) throw new ServiceError('invalid_input', 'That is not a valid scan id.');
	const { data, error } = await scope.db
		.from('scans')
		.select(COLUMNS)
		.eq('id', scanId)
		.eq('user_id', scope.userId)
		.maybeSingle();
	if (error) throw new ServiceError('unavailable', 'Could not load that scan right now.', dbDiag(error));
	if (!data) throw new ServiceError('not_found', 'No scan with that id in this account.');
	return data as unknown as ScanRow;
}

/** The canonical report of one of the user's scans. */
export async function getReport(scope: UserScope, scanId: string): Promise<CanonicalReport> {
	return canonicalFromScanRow(await loadScan(scope, scanId));
}

/** The newest scan id (optionally of one site), or null when there is none. */
export async function latestScanId(scope: UserScope, domain?: string | null): Promise<string | null> {
	const [first] = await listScans(scope, { domain, limit: 1 });
	return first?.scanId ?? null;
}

/** Scores and the headline facts of one scan. */
export async function getScanOverview(scope: UserScope, scanId: string) {
	const row = await loadScan(scope, scanId);
	const r = canonicalFromScanRow(row);
	const counts = issueCounts(r);
	return {
		...listItem(row),
		reportPath: `/scan/${row.id}`,
		scoring: scoringView(r),
		whatItSeemsLike: r.human.firstImpression,
		aiSummary: r.ai.summary,
		issuesCount: counts.total,
		issuesBySeverity: r.scoring.legacy
			? null
			: { critical: counts.critical, high: counts.high, medium: counts.medium, low: counts.low },
		checklistDone: counts.done,
		aiVisibility: r.visibility.note,
	};
}

/**
 * Human Understanding: can a first-time visitor tell what the business does,
 * for whom, and why to act? Everything is from the saved scan.
 */
export async function getHumanUnderstanding(scope: UserScope, scanId: string) {
	const r = await getReport(scope, scanId);
	return {
		scanId,
		domain: r.domain,
		createdAt: r.scannedAt,
		scoring: scoringView(r),
		humanUnderstandingScore: r.scores.human,
		breakdown: r.breakdown ? r.breakdown.human.map(criterionView) : null,
		breakdownNote: r.breakdown ? null : BREAKDOWN_UNAVAILABLE,
		whatItSeemsLike: r.human.firstImpression,
		valueProposition: r.human.valueProposition,
		likelyAudience: r.human.audience,
		visitorConfusions: r.human.confusions,
		issues: r.issues
			.filter((i) => i.pillar === 'human_understanding' || i.pillar === null)
			.slice(0, 12)
			.map(issueView),
		suggestedCopy: r.copy,
		reviewCoverage: r.review,
	};
}

/**
 * AI Understanding: can an AI system read and classify the business? From
 * the saved scan; technical checks are the ones stored at scan time.
 */
export async function getAiUnderstanding(scope: UserScope, scanId: string) {
	const r = await getReport(scope, scanId);
	return {
		scanId,
		domain: r.domain,
		createdAt: r.scannedAt,
		scoring: scoringView(r),
		aiUnderstandingScore: r.scores.ai,
		technicalScore: r.scores.technical,
		breakdown: r.breakdown ? r.breakdown.ai.map(criterionView) : null,
		breakdownNote: r.breakdown ? null : BREAKDOWN_UNAVAILABLE,
		howAiSummarisesTheSite: r.ai.summary,
		howAnIndexerReadsIt: r.ai.indexerRead,
		missingKeywords: r.ai.missingKeywords,
		structureFixes: r.ai.structureFixes,
		technicalChecks: r.technical.checks
			? r.technical.checks.map((c) => ({ check: c.label, status: c.status, impact: c.impact, detail: c.detail }))
			: null,
		issues: r.issues
			.filter((i) => i.pillar === 'ai_understanding')
			.slice(0, 12)
			.map(issueView),
		aiVisibility: r.visibility.note,
	};
}

/** The saved action plan and the prioritised issues of a scan. */
export async function getRecommendations(scope: UserScope, scanId: string) {
	const r = await getReport(scope, scanId);
	return {
		scanId,
		domain: r.domain,
		createdAt: r.scannedAt,
		steps: r.actionPlan.slice(0, 10),
		prioritisedIssues: r.issues.slice(0, 10).map(issueView),
	};
}

/** One issue of one of the user's scans (e.g. the issue the user selected). */
export async function getIssue(scope: UserScope, scanId: string, issueId: string) {
	const r = await getReport(scope, scanId);
	const issue = r.issues.find((i) => i.id === issueId);
	if (!issue) throw new ServiceError('not_found', 'No issue with that id in this scan.');
	return { scanId, domain: r.domain, ...issueView(issue) };
}
