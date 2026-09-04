// lib/agent/tools.ts
// SERVER ONLY. Ari Agent's tools: name, description, input schema and what
// each one runs. Every tool is read-only and calls an application service
// (lib/agent/services); none duplicates analysis logic.
//
// propose_scan is the only tool that relates to an action, and it does not
// act: it returns a proposal card. The scan starts only when the user presses
// the card's button, which calls the existing POST /api/analyze (sign-in,
// plan limits, daily caps and the scan claim are all enforced there).
//
// Not exposed on purpose (not built yet): AI visibility measurement,
// competitor comparison, monitoring set-up. The system prompt tells the model
// to say so rather than imitate them.

import { getEntitlements } from '@/lib/entitlements.server';
import { scanDenial } from '@/lib/entitlements';
import { normalizeDomain } from '@/lib/domain';
import type { AgentCard } from './types';
import type { ObjectSchema } from './schema';
import {
	getAiUnderstanding,
	getHumanUnderstanding,
	getRecommendations,
	getScanOverview,
	latestScanId,
	listScans,
	ServiceError,
	type UserScope,
} from './services/scans';
import { getWorkspace } from './services/workspace';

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
					},
				],
			};
		},
	},
	{
		name: 'get_human_understanding',
		label: 'Reading human understanding findings',
		description:
			'Human Understanding findings of a saved scan: what the site seems to be, value proposition, likely audience, visitor confusions, top issues with fixes (and whether the user marked them done), and suggested headline, subheadline and call to action.',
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
			'AI Understanding findings of a saved scan: how an AI system summarises the business, how an indexer reads it, missing keywords, structured-data suggestions, AI score and the technical score stored at scan time. This is not a measurement of AI search visibility.',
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
			'Saved scans, newest first, with their scores. Use it to compare scans of the same site over time.',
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
								scans: scans.map(({ scanId, domain: d, createdAt, overall, human, ai }) => ({
									scanId,
									domain: d,
									createdAt,
									overall,
									human,
									ai,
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
			'The saved action plan of a scan: prioritised steps with impact, effort and details, in the order the scan gave them.',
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
];

/** https:// added to a bare domain; null for anything that is not http(s). */
export function toHttpUrl(raw: string): string | null {
	let v = raw.trim();
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v}`;
	try {
		const u = new URL(v);
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
		if (u.username || u.password) return null;
		if (!u.hostname.includes('.')) return null;
		return u.toString();
	} catch {
		return null;
	}
}

export function findTool(name: string): AgentTool | undefined {
	return TOOLS.find((t) => t.name === name);
}
