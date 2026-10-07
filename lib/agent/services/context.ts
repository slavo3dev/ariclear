// lib/agent/services/context.ts
// SERVER ONLY. Verifies the page context the browser sent with a chat
// message. The browser supplies identifiers only; every one is checked
// against the signed-in user's own data, and anything that does not verify
// is dropped (never trusted, never echoed to the model):
//   * scanId          must be one of the user's scans (RLS + user_id filter);
//   * selectedIssueId must exist in that scan;
//   * websiteDomain   must be one of the user's sites or scanned domains;
//   * formId/actions  must be in the action registry (lib/agent/actions);
//   * formValues      only the registered fields of that form, size-capped.
// Scores, plan and ownership always come from the database, never from here.

import { normalizeDomain } from '@/lib/domain';
import { FORM_REGISTRY, type ActionType, type FormTarget } from '../actions';
import type { AriPageContext, PageType } from '../pageContext';
import { getIssue, getScanOverview, listScans, type UserScope } from './scans';

export type VerifiedContext = {
	pageType: PageType;
	scan: { scanId: string; domain: string; scoringVersion: number } | null;
	issue: { issueId: string; title: string } | null;
	websiteDomain: string | null;
	form: { target: FormTarget; label: string; values: Record<string, string> } | null;
	actions: ActionType[];
};

const PAGE_LABEL: Record<PageType, string> = {
	dashboard: 'the dashboard',
	scan_new: 'the new-scan page (website URL form)',
	scan_report: 'a scan report',
	history: 'the scan history',
	brand_awareness: 'the brand alignment page',
	pricing: 'the plans and pricing page',
	other: 'another AriClear page',
};

export async function verifyPageContext(
	scope: UserScope,
	ctx: AriPageContext | null,
	/** Legacy focus (/agent?scan=<id>), verified the same way. */
	fallbackScanId: string | null = null,
): Promise<VerifiedContext | null> {
	const scanId = ctx?.scanId ?? fallbackScanId;
	if (!ctx && !scanId) return null;

	let scan: VerifiedContext['scan'] = null;
	if (scanId) {
		try {
			const s = await getScanOverview(scope, scanId);
			scan = { scanId: s.scanId, domain: s.domain, scoringVersion: s.scoringVersion };
		} catch {
			scan = null; // not the user's scan, or gone: dropped
		}
	}

	let issue: VerifiedContext['issue'] = null;
	if (scan && ctx?.selectedIssueId) {
		try {
			const i = await getIssue(scope, scan.scanId, ctx.selectedIssueId);
			issue = { issueId: i.issueId, title: i.title };
		} catch {
			issue = null;
		}
	}

	let websiteDomain: string | null = null;
	if (ctx?.websiteDomain) {
		const d = normalizeDomain(ctx.websiteDomain);
		if (scan?.domain === d) websiteDomain = d;
		else {
			try {
				const mine = await listScans(scope, { domain: d, limit: 1 });
				if (mine.length > 0) websiteDomain = d;
			} catch {
				websiteDomain = null;
			}
		}
	}

	const form =
		ctx?.formId
			? { target: ctx.formId, label: FORM_REGISTRY[ctx.formId].label, values: ctx.formValues ?? {} }
			: null;

	return {
		pageType: ctx?.pageType ?? 'scan_report',
		scan,
		issue,
		websiteDomain,
		form,
		actions: ctx?.actions ?? [],
	};
}

/** Plain-text lines for the per-turn context block (verified facts only). */
export function contextLines(v: VerifiedContext): { lines: string[]; formValues: Record<string, string> | null } {
	const lines = [`The user is on ${PAGE_LABEL[v.pageType]}.`];
	if (v.scan) {
		lines.push(
			`Report in view: scan ${v.scan.scanId} of ${v.scan.domain} (scoring v${v.scan.scoringVersion}). "This report" or "my score" means this scan.`,
		);
	}
	if (v.issue) lines.push(`Selected issue: id "${v.issue.issueId}" in that scan. "This issue" means it; read it with get_issue.`);
	if (v.websiteDomain && v.websiteDomain !== v.scan?.domain) lines.push(`Website in view: ${v.websiteDomain}.`);
	if (v.form) {
		lines.push(
			`A form is on the page: ${v.form.label} (target "${v.form.target}"). To fill it, propose values with the matching propose_* tool; the user previews and applies them.`,
		);
	}
	return { lines, formValues: v.form && Object.keys(v.form.values).length ? v.form.values : null };
}
