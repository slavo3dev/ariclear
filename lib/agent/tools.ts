// lib/agent/tools.ts
// SERVER ONLY. Ari Agent's tools: name, description, input schema and what
// each one runs. Every tool is read-only and calls an application service
// (lib/agent/services); none duplicates analysis logic.
//
// Tools that relate to actions never act. propose_scan returns a proposal
// card; the scan starts only when the user presses its button, which calls
// the existing POST /api/analyze (sign-in, plan limits, daily caps and the
// scan claim are all enforced there). The propose_*_fill tools return a
// form proposal validated against the action registry (lib/agent/actions);
// the browser validates it again, previews it, and changes the form only
// when the user presses Apply. open_report links only to a scan the server
// verified as the user's.
//
// Not exposed on purpose (not built yet): AI visibility measurement,
// competitor comparison, monitoring set-up. The system prompt tells the model
// to say so rather than imitate them.

import { getEntitlements } from '@/lib/entitlements.server';
import { scanDenial } from '@/lib/entitlements';
import { normalizeDomain } from '@/lib/domain';
import type { AgentCard } from './types';
import { FORM_REGISTRY, safeHttpUrl, validateFormFields, type FormTarget } from './actions';
import { getPlanOptions } from './services/plans';
import type { ObjectSchema } from './schema';
import {
	getAiUnderstanding,
	getHumanUnderstanding,
	getIssue,
	getRecommendations,
	getScanOverview,
	latestScanId,
	listScans,
	ServiceError,
	type UserScope,
} from './services/scans';
import { getWorkspace } from './services/workspace';
import { getPortfolio } from './services/portfolio';

export type ToolOutput = {
	/** What the model receives (as JSON, fenced as untrusted data). */
	data: unknown;
	/** Structured components shown to the user. */
	cards?: AgentCard[];
};

export type AgentTool = {
	name: string;
	/** Shown in the UI while the tool runs, e.g. "Reading your latest scan". */
	label: string;
	description: string;
	inputSchema: ObjectSchema;
	run: (scope: UserScope, input: Record<string, string | number>) => Promise<ToolOutput>;
};

const DOMAIN_PROP = {
	type: 'string' as const,
	maxLength: 253,
	description: 'A website domain from the workspace, e.g. "example.com". Leave out for all sites.',
};
const SCAN_ID_PROP = {
	type: 'string' as const,
	format: 'uuid' as const,
	description: 'A scan id from the workspace or an earlier tool result. Leave out for the newest scan.',
};

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** The scan to use: the one asked for, or the newest one. */
async function scanIdOrLatest(scope: UserScope, input: Record<string, string | number>) {
	const id = str(input.scan_id) ?? (await latestScanId(scope, str(input.domain)));
	if (!id) throw new ServiceError('not_found', 'There is no saved scan yet. Suggest running one.');
	return id;
}


const REASON_PROP = {
	type: 'string' as const,
	minLength: 3,
	maxLength: 300,
	description: 'One sentence the user sees: why these values.',
};

/** Brand form fields as tool properties (from the action registry). */
const BRAND_PROPS = Object.fromEntries(
	Object.entries(FORM_REGISTRY.brand_check.fields).map(([key, f]) => [
		key,
		{ type: 'string' as const, maxLength: f.max, description: `${f.label} (max ${f.max} characters).` },
	]),
);

/** A validated form proposal (the registry decides what may be proposed). */
function formProposal(
	target: FormTarget,
	action: 'populate_form' | 'propose_rewrite_test',
	raw: Record<string, string | number | undefined>,
	reason: string | number | undefined,
	scanId: string | null,
): ToolOutput {
	const given = Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string' && v.trim()));
	const v = validateFormFields(target, given);
	if (!v.ok) throw new ServiceError('invalid_input', v.error);
	return {
		data: {
			proposed: true,
			applied: false,
			target,
			fields: v.fields,
			message: 'The user sees a preview with an Apply button. Nothing changes until they press it; nothing is submitted for them.',
		},
		cards: [
			{
				kind: 'form_action',
				action,
				target,
				fields: v.fields,
				reason: String(reason ?? ''),
				requiresConfirmation: true,
				scanId,
			},
		],
	};
}

export const TOOLS: AgentTool[] = [
	{
		name: 'get_business_overview',
		label: 'Looking at your account',
		description:
			'The account plan, its tracked websites with the latest scan of each, and which capabilities are not available yet. Use it when you need the list of sites or plan limits.',
		inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
		run: async (scope) => ({ data: await getWorkspace(scope) }),
	},
	{
		name: 'get_portfolio',
		label: 'Looking at all your websites',
		description:
			'Every website in the account with its latest scan: date, scoring version, Human Understanding, AI Understanding, technical and overall scores, and open issues. Use it for questions about all websites (which needs most work, an overview). It shows the user a table. If mixedVersions is true the scores are not directly comparable: do not rank or average them.',
		inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
		run: async (scope) => {
			const p = await getPortfolio(scope);
			return {
				data: { mixedVersions: p.card.mixedVersions, note: p.note, legacyDomains: p.legacyDomains, sites: p.card.sites },
				cards: p.card.sites.length ? [p.card] : undefined,
			};
		},
	},
	{
		name: 'get_latest_scan',
		label: 'Reading your latest scan',
		description:
			'Scores and headline facts of the newest saved scan (optionally of one website): overall, human understanding, AI understanding and technical scores, date and report link.',
		inputSchema: {
			type: 'object',
			properties: { domain: DOMAIN_PROP },
			required: [],
			additionalProperties: false,
		},
		run: async (scope, input) => {
			const id = await latestScanId(scope, str(input.domain));
			if (!id) {
				return { data: { found: false, message: 'No saved scan yet for this account or site.' } };
			}
			const s = await getScanOverview(scope, id);
			return {
				data: s,
				cards: [
					{
						kind: 'scan_summary',
						scanId: s.scanId,
						url: s.url,
						domain: s.domain,
						createdAt: s.createdAt,
						overall: s.overall,
						human: s.human,
						ai: s.ai,
						technical: s.technical,
						scoringVersion: s.scoringVersion,
					},
				],
			};
		},
	},
	{
		name: 'get_human_understanding',
		label: 'Reading human understanding findings',
		description:
			'Human Understanding findings of a saved scan: the Human Understanding score with its rubric breakdown (or breakdownNote when the scan used legacy scoring), what the site seems to be, value proposition, likely audience, visitor confusions, issues (id, category, severity, evidence, fix, marked done) and suggested headline, subheadline and call to action.',
		inputSchema: {
			type: 'object',
			properties: { scan_id: SCAN_ID_PROP, domain: DOMAIN_PROP },
			required: [],
			additionalProperties: false,
		},
		run: async (scope, input) => ({
			data: await getHumanUnderstanding(scope, await scanIdOrLatest(scope, input)),
		}),
	},
	{
		name: 'get_ai_understanding',
		label: 'Reading AI understanding findings',
		description:
			'AI Understanding findings of a saved scan: the AI Understanding score with its rubric breakdown (or breakdownNote for legacy scans), how an AI system summarises the business, how an indexer reads it, missing keywords, structure fixes, technical checks stored at scan time (when available) and AI Understanding issues. This is NOT a measurement of AI search visibility.',
		inputSchema: {
			type: 'object',
			properties: { scan_id: SCAN_ID_PROP, domain: DOMAIN_PROP },
			required: [],
			additionalProperties: false,
		},
		run: async (scope, input) => ({
			data: await getAiUnderstanding(scope, await scanIdOrLatest(scope, input)),
		}),
	},
	{
		name: 'get_scan_history',
		label: 'Reading your scan history',
		description:
			'Saved scans, newest first, with their scores and scoring version. Use it to compare scans of the same site over time. Scores with different scoringVersion values use different methods and are not directly comparable.',
		inputSchema: {
			type: 'object',
			properties: {
				domain: DOMAIN_PROP,
				limit: { type: 'integer', minimum: 1, maximum: 20, description: 'How many scans (default 10).' },
			},
			required: [],
			additionalProperties: false,
		},
		run: async (scope, input) => {
			const domain = str(input.domain) ?? null;
			const scans = await listScans(scope, {
				domain,
				limit: typeof input.limit === 'number' ? input.limit : 10,
			});
			return {
				data: { scans },
				cards: scans.length
					? [
							{
								kind: 'scan_history',
								domain: domain ? normalizeDomain(domain) : null,
								scans: scans.map(({ scanId, domain: d, createdAt, overall, human, ai, scoringVersion }) => ({
									scanId,
									domain: d,
									createdAt,
									overall,
									human,
									ai,
									scoringVersion,
								})),
							},
						]
					: undefined,
			};
		},
	},
	{
		name: 'get_recommendations',
		label: 'Reading the action plan',
		description:
			'The saved action plan of a scan (steps with impact, effort and details) and its issues in priority order (severity, then impact, then effort).',
		inputSchema: {
			type: 'object',
			properties: { scan_id: SCAN_ID_PROP, domain: DOMAIN_PROP },
			required: [],
			additionalProperties: false,
		},
		run: async (scope, input) => {
			const rec = await getRecommendations(scope, await scanIdOrLatest(scope, input));
			return {
				data: rec,
				cards: rec.steps.length
					? [{ kind: 'recommendations', scanId: rec.scanId, domain: rec.domain, steps: rec.steps }]
					: undefined,
			};
		},
	},
	{
		name: 'propose_scan',
		label: 'Preparing a scan proposal',
		description:
			'Propose a new website scan to the user. This does NOT run a scan: it shows the user a button, and the scan starts only if they press it. Use only when the user asks for a new or fresh scan, or agrees to one you suggested.',
		inputSchema: {
			type: 'object',
			properties: {
				url: { type: 'string', minLength: 3, maxLength: 2000, description: 'The page to scan, e.g. "https://example.com".' },
				reason: { type: 'string', minLength: 3, maxLength: 300, description: 'One sentence the user sees: why scan now.' },
			},
			required: ['url', 'reason'],
			additionalProperties: false,
		},
		run: async (scope, input) => {
			const url = toHttpUrl(String(input.url));
			if (!url) throw new ServiceError('invalid_input', 'That is not a valid website address.');
			const domain = normalizeDomain(url);
			let allowed = false;
			let note: string | null = null;
			try {
				const denied = scanDenial(await getEntitlements(scope.userId), domain);
				allowed = !denied;
				note = denied?.message ?? null;
			} catch {
				note = 'Could not check your plan; the scan page will tell you.';
			}
			return {
				data: {
					proposed: true,
					scanStarted: false,
					url,
					allowedByPlan: allowed,
					note,
					message: 'A button was shown. The scan runs only if the user presses it.',
				},
				cards: [{ kind: 'scan_proposal', url, domain, reason: String(input.reason), allowed, note }],
			};
		},
	},

	{
		name: 'get_issue',
		label: 'Reading the selected issue',
		description:
			'One issue of a saved scan by its id (from the context block or an earlier tool result): title, category, severity, evidence with its confidence, why it matters and the fix.',
		inputSchema: {
			type: 'object',
			properties: {
				scan_id: { ...SCAN_ID_PROP, description: 'The scan the issue belongs to.' },
				issue_id: { type: 'string', minLength: 1, maxLength: 80, description: 'The issue id, e.g. "issue-0".' },
			},
			required: ['scan_id', 'issue_id'],
			additionalProperties: false,
		},
		run: async (scope, input) => ({ data: await getIssue(scope, String(input.scan_id), String(input.issue_id)) }),
	},
	{
		name: 'get_plan_options',
		label: 'Reading the plans',
		description:
			"AriClear's plans (price, websites, paid features, Ari messages per day) and the user's current plan. Read-only: it cannot change a plan or billing.",
		inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
		run: async (scope) => ({ data: await getPlanOptions(scope) }),
	},
	{
		name: 'open_report',
		label: 'Finding the report',
		description:
			'Show the user a button that opens one of their saved reports. Use when the user wants to go to a report. Only works for scans in this account.',
		inputSchema: {
			type: 'object',
			properties: {
				scan_id: { ...SCAN_ID_PROP, description: 'The scan whose report to open.' },
				reason: { type: 'string', minLength: 3, maxLength: 200, description: 'One short sentence the user sees.' },
			},
			required: ['scan_id', 'reason'],
			additionalProperties: false,
		},
		run: async (scope, input) => {
			const s = await getScanOverview(scope, String(input.scan_id));
			return {
				data: { shown: true, scanId: s.scanId, domain: s.domain, reportPath: s.reportPath },
				cards: [{ kind: 'report_link', scanId: s.scanId, domain: s.domain, createdAt: s.createdAt, reason: String(input.reason) }],
			};
		},
	},
	{
		name: 'propose_scan_url_fill',
		label: 'Preparing the scan form',
		description:
			'Propose a website address for the scan form on the new-scan page. Shows the user a preview with an Apply button; nothing is filled or scanned until they act. Prefer propose_scan when the user wants the scan run.',
		inputSchema: {
			type: 'object',
			properties: {
				url: { type: 'string', minLength: 3, maxLength: 2048, description: 'The website address, e.g. "https://example.com".' },
				reason: REASON_PROP,
			},
			required: ['url', 'reason'],
			additionalProperties: false,
		},
		run: async (scope, input) => formProposal('scan_url', 'populate_form', { url: input.url }, input.reason, null),
	},
	{
		name: 'propose_rewrite_fill',
		label: 'Preparing your rewrite',
		description:
			'Propose new hero copy for the "Test your rewrite" form on a report page: headline, subheadline and call to action. The user previews the values and presses Apply (they can undo). With mode "fill_and_test" the card also offers a button to score the rewrite, which the user must press. Never claims the copy was applied or tested.',
		inputSchema: {
			type: 'object',
			properties: {
				headline: { type: 'string', minLength: 1, maxLength: 200, description: 'Headline (max 200 characters).' },
				subheadline: { type: 'string', maxLength: 400, description: 'Subheadline (max 400 characters).' },
				cta: { type: 'string', maxLength: 80, description: 'Button text (max 80 characters).' },
				scan_id: { ...SCAN_ID_PROP, description: 'The report whose rewrite form to fill (the report in view).' },
				mode: { type: 'string', enum: ['fill', 'fill_and_test'], description: '"fill" (default) or "fill_and_test".' },
				reason: REASON_PROP,
			},
			required: ['headline', 'reason'],
			additionalProperties: false,
		},
		run: async (scope, input) => {
			let scanId: string | null = null;
			if (str(input.scan_id)) scanId = (await getScanOverview(scope, String(input.scan_id))).scanId;
			return formProposal(
				'website_rewrite',
				input.mode === 'fill_and_test' ? 'propose_rewrite_test' : 'populate_form',
				{ headline: input.headline, subheadline: input.subheadline, cta: input.cta },
				input.reason,
				scanId,
			);
		},
	},
	{
		name: 'propose_brand_fill',
		label: 'Preparing the brand check form',
		description:
			'Propose values for the brand alignment form: website, business name, and the handle and bio of each social profile. Only use text the user gave you or that is in their saved scans; never invent a profile or handle. The user previews and applies; the check runs only when they press its button.',
		inputSchema: {
			type: 'object',
			properties: { ...BRAND_PROPS, reason: REASON_PROP },
			required: ['reason'],
			additionalProperties: false,
		},
		run: async (_scope, input) => {
			const { reason, ...fields } = input;
			return formProposal('brand_check', 'populate_form', fields, reason, null);
		},
	},
];

/** https:// added to a bare domain; null for anything that is not http(s). */
export const toHttpUrl = safeHttpUrl;

export function findTool(name: string): AgentTool | undefined {
	return TOOLS.find((t) => t.name === name);
}
