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
// analysis or invent a measurement.

import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeDomain } from '@/lib/domain';

/** Who is asking, and a database client that can only see their rows. */
export type UserScope = {
	userId: string;
	db: SupabaseClient;
};

/** A failure that is safe to show to the user and to the model. */
export class ServiceError extends Error {
	readonly code: 'not_found' | 'invalid_input' | 'unavailable';
	constructor(code: ServiceError['code'], message: string) {
		super(message);
		this.name = 'ServiceError';
		this.code = code;
	}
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
};

type ActionStep = {
	title: string;
	impact: 'high' | 'medium' | 'low';
	effort: 'low' | 'medium' | 'high';
	details: string;
};

type ScanRow = {
	id: string;
	domain: string;
	url: string;
	created_at: string;
	overall_score: number;
	human_score: number;
	ai_score: number;
	technical_score: number | null;
	human_clarity_description: string | null;
	human_value_prop: string | null;
	human_audience: string | null;
	human_confusions: unknown;
	ai_comprehension: string | null;
	ai_indexer_read: string | null;
	ai_missing_keywords: unknown;
	suggested_headline: string | null;
	suggested_subheadline: string | null;
	suggested_cta: string | null;
	action_plan: unknown;
	issues: unknown;
	checklist: unknown;
	suggestions: unknown;
};

const LIST_COLUMNS = 'id, domain, url, created_at, overall_score, human_score, ai_score, technical_score';
const FULL_COLUMNS = [
	LIST_COLUMNS,
	'human_clarity_description, human_value_prop, human_audience, human_confusions',
	'ai_comprehension, ai_indexer_read, ai_missing_keywords',
	'suggested_headline, suggested_subheadline, suggested_cta',
	'action_plan, issues, checklist, suggestions',
].join(', ');

const strings = (v: unknown, max = 20): string[] =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max) : [];

function steps(v: unknown): ActionStep[] {
	if (!Array.isArray(v)) return [];
	const level = <T extends string>(x: unknown, allowed: readonly T[], d: T): T =>
		allowed.includes(x as T) ? (x as T) : d;
	return v
		.filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object')
		.map((s) => ({
			title: String(s.title ?? ''),
			impact: level(s.impact, ['high', 'medium', 'low'] as const, 'medium'),
			effort: level(s.effort, ['low', 'medium', 'high'] as const, 'medium'),
			details: String(s.details ?? ''),
		}))
		.filter((s) => s.title)
		.slice(0, 10);
}

function listItem(r: ScanRow): ScanListItem {
	return {
		scanId: r.id,
		domain: r.domain,
		url: r.url,
		createdAt: r.created_at,
		overall: r.overall_score,
		human: r.human_score,
		ai: r.ai_score,
		technical: r.technical_score,
	};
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
		.select(LIST_COLUMNS)
		.eq('user_id', scope.userId)
		.order('created_at', { ascending: false })
		.limit(limit);
	if (opts.domain) q = q.eq('domain', normalizeDomain(opts.domain));
	const { data, error } = await q;
	if (error) throw new ServiceError('unavailable', 'Could not load your scans right now.');
	return ((data ?? []) as unknown as ScanRow[]).map(listItem);
}

async function loadScan(scope: UserScope, scanId: string): Promise<ScanRow> {
	if (!isUuid(scanId)) throw new ServiceError('invalid_input', 'That is not a valid scan id.');
	const { data, error } = await scope.db
		.from('scans')
		.select(FULL_COLUMNS)
		.eq('id', scanId)
		.eq('user_id', scope.userId)
		.maybeSingle();
	if (error) throw new ServiceError('unavailable', 'Could not load that scan right now.');
	if (!data) throw new ServiceError('not_found', 'No scan with that id in this account.');
	return data as unknown as ScanRow;
}

/** The newest scan id (optionally of one site), or null when there is none. */
export async function latestScanId(scope: UserScope, domain?: string | null): Promise<string | null> {
	const [first] = await listScans(scope, { domain, limit: 1 });
	return first?.scanId ?? null;
}

/** Scores and the headline facts of one scan. */
export async function getScanOverview(scope: UserScope, scanId: string) {
	const r = await loadScan(scope, scanId);
	const checklist = Array.isArray(r.checklist) ? (r.checklist as Array<{ checked?: unknown }>) : [];
	return {
		...listItem(r),
		reportPath: `/scan/${r.id}`,
		whatItSeemsLike: r.human_clarity_description,
		aiSummary: r.ai_comprehension,
		issuesCount: Array.isArray(r.issues) ? r.issues.length : 0,
		checklistDone: checklist.filter((c) => c?.checked === true).length,
	};
}

/**
 * Human Understanding: can a first-time visitor tell what the business does,
 * for whom, and why to act? Everything is from the saved scan.
 */
export async function getHumanUnderstanding(scope: UserScope, scanId: string) {
	const r = await loadScan(scope, scanId);
	const issues = Array.isArray(r.issues) ? (r.issues as Array<Record<string, unknown>>) : [];
	const checked = new Map<string, boolean>(
		(Array.isArray(r.checklist) ? (r.checklist as Array<Record<string, unknown>>) : []).map((c) => [
			String(c?.id ?? ''),
			c?.checked === true,
		]),
	);
	return {
		scanId: r.id,
		domain: r.domain,
		createdAt: r.created_at,
		humanScore: r.human_score,
		whatItSeemsLike: r.human_clarity_description,
		valueProposition: r.human_value_prop,
		likelyAudience: r.human_audience,
		visitorConfusions: strings(r.human_confusions),
		topIssues: issues.slice(0, 10).map((i) => ({
			issue: String(i?.issue ?? ''),
			whyItHurts: String(i?.whyItHurts ?? ''),
			fix: String(i?.fix ?? ''),
			markedDone: checked.get(String(i?.id ?? '')) ?? false,
		})),
		suggestedCopy: {
			headline: r.suggested_headline,
			subheadline: r.suggested_subheadline,
			cta: r.suggested_cta,
		},
	};
}

/**
 * AI Understanding: can an AI system read and classify the business? From
 * the saved scan; the technical score is the one stored at scan time.
 */
export async function getAiUnderstanding(scope: UserScope, scanId: string) {
	const r = await loadScan(scope, scanId);
	return {
		scanId: r.id,
		domain: r.domain,
		createdAt: r.created_at,
		aiScore: r.ai_score,
		technicalScore: r.technical_score,
		howAiSummarisesTheSite: r.ai_comprehension,
		howAnIndexerReadsIt: r.ai_indexer_read,
		missingKeywords: strings(r.ai_missing_keywords),
		structuredDataSuggestions: strings(r.suggestions),
	};
}

/** The saved action plan of a scan, in the scan's own order. */
export async function getRecommendations(scope: UserScope, scanId: string) {
	const r = await loadScan(scope, scanId);
	return {
		scanId: r.id,
		domain: r.domain,
		createdAt: r.created_at,
		steps: steps(r.action_plan),
	};
}
