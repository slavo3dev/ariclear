// lib/agent/pageContext.ts
// Typed page context for the contextual Ari Assistant. Pure: shared by the
// browser (pages register their context) and the server (which parses it
// with a closed shape, then verifies every identifier against the user's own
// data in lib/agent/services/context.ts).
//
// The browser only supplies identifiers and allowlisted form values. It never
// supplies scores, plan, ownership or authorization claims, and the server
// would ignore them if it did.

import { allowlistFormValues, isActionType, isFormTarget, type ActionType, type FormTarget } from './actions';

export const PAGE_TYPES = [
	'dashboard',
	'scan_new',
	'scan_report',
	'history',
	'brand_awareness',
	'pricing',
	'other',
] as const;
export type PageType = (typeof PAGE_TYPES)[number];

/** What a page registers (useAriPageContext). */
export type AriPageContextInput = {
	pageType: PageType;
	websiteDomain?: string | null;
	scanId?: string | null;
	selectedIssueId?: string | null;
	formId?: FormTarget | null;
	actions?: ActionType[];
	formValues?: Record<string, string> | null;
};

/** The context sent with a chat message. */
export type AriPageContext = AriPageContextInput & { route: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN = /^[a-z0-9.-]{1,253}$/i;
const ISSUE_ID = /^[a-z0-9:_.-]{1,80}$/i;
const ROUTE = /^\/[a-z0-9/_-]{0,120}$/i;
const KEYS = new Set(['route', 'pageType', 'websiteDomain', 'scanId', 'selectedIssueId', 'formId', 'actions', 'formValues']);

const isPageType = (v: unknown): v is PageType =>
	typeof v === 'string' && (PAGE_TYPES as readonly string[]).includes(v);

/**
 * Parse a context from a request body. Unknown keys make it invalid (closed
 * shape); malformed optional values are dropped. Returns null when there is
 * no usable context.
 */
export function parsePageContext(raw: unknown): AriPageContext | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const c = raw as Record<string, unknown>;
	if (Object.keys(c).some((k) => !KEYS.has(k))) return null;
	if (!isPageType(c.pageType)) return null;
	const route = typeof c.route === 'string' && ROUTE.test(c.route) ? c.route : '/';
	const formId = isFormTarget(c.formId) ? c.formId : null;
	return {
		route,
		pageType: c.pageType,
		websiteDomain:
			typeof c.websiteDomain === 'string' && DOMAIN.test(c.websiteDomain) ? c.websiteDomain.toLowerCase() : null,
		scanId: typeof c.scanId === 'string' && UUID.test(c.scanId) ? c.scanId : null,
		selectedIssueId:
			typeof c.selectedIssueId === 'string' && ISSUE_ID.test(c.selectedIssueId) ? c.selectedIssueId : null,
		formId,
		actions: Array.isArray(c.actions) ? [...new Set(c.actions.filter(isActionType))].slice(0, 8) : [],
		formValues: formId ? allowlistFormValues(formId, c.formValues) : null,
	};
}

// ─── Suggested questions ────────────────────────────────────────────────────

export type Suggestion = { label: string; text: string };

const S = (label: string, text = label): Suggestion => ({ label, text });

/** Owner's list (Phase 02.2 §4.4), limited to what is implemented. */
export const PAGE_SUGGESTIONS: Record<PageType, Suggestion[]> = {
	dashboard: [S('How is my website performing?'), S('What should I improve next?')],
	scan_new: [S('Help me analyze my website.'), S('What information do I need?')],
	scan_report: [
		S('Explain my Human Understanding score.'),
		S('Explain my AI Understanding score.'),
		S('Which issues should I fix first?'),
	],
	history: [S('Compare my last two scans.'), S('What has improved?')],
	brand_awareness: [S('Is my brand messaging consistent?')],
	pricing: [S('Which plan supports the features I need?')],
	other: [],
};

export const ISSUE_SUGGESTIONS: Suggestion[] = [S('Why is this important?'), S('Show me how to fix this.')];
export const REWRITE_SUGGESTIONS: Suggestion[] = [S('Improve my homepage copy.'), S('Populate the rewrite fields for me.')];

/** Suggested questions for a context (most specific first). */
export function suggestionsFor(ctx: AriPageContextInput | null): Suggestion[] {
	if (!ctx) return [];
	const out: Suggestion[] = [];
	if (ctx.selectedIssueId) out.push(...ISSUE_SUGGESTIONS);
	out.push(...PAGE_SUGGESTIONS[ctx.pageType]);
	if (ctx.formId === 'website_rewrite') out.push(...REWRITE_SUGGESTIONS);
	return out;
}
