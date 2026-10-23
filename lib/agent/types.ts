// lib/agent/types.ts
// Provider-independent types for Ari Agent, shared by the server (agent
// layer, API routes) and the browser (the /agent page). Pure: no server-only
// imports, no model SDK types.
//
// Layers (see docs/architecture/AGENT-ARCHITECTURE.md):
//   services (lib/agent/services)   read the user's data; reusable by an MCP server later
//   tools    (lib/agent/tools)      names, input schemas, validation, call services
//   executor (lib/agent/executor)   authorization, rate limits, timeouts, safe errors
//   model    (lib/agent/model)      one adapter per provider (Claude today)
//   orchestrator                    the loop: model -> tools -> model, emits events
//   conversations                   persistence of conversations and messages

import type { FormTarget } from './actions';

// ─── Structured result cards (rendered by the UI) ───────────────────────────

export type ScanSummaryCard = {
	kind: 'scan_summary';
	scanId: string;
	url: string;
	domain: string;
	createdAt: string;
	overall: number;
	human: number;
	ai: number;
	technical: number | null;
	/** Scoring methodology (1 = legacy, 2 = rubric). Absent on cards saved before Phase 02.3. */
	scoringVersion?: number;
};

export type ScanHistoryCard = {
	kind: 'scan_history';
	domain: string | null;
	scans: Array<{
		scanId: string;
		domain: string;
		createdAt: string;
		overall: number;
		human: number;
		ai: number;
		/** Absent on cards saved before Phase 02.3. */
		scoringVersion?: number;
	}>;
};

/**
 * Every tracked website with its latest scan (Phase 02.3). All numbers come
 * from saved scans via lib/agent/services; the model never supplies them.
 * `mixedVersions` is true when the latest scans use different scoring
 * methods: the UI then says the scores are not directly comparable and
 * shows no ranking or average.
 */
export type PortfolioCard = {
	kind: 'portfolio';
	mixedVersions: boolean;
	sites: Array<{
		domain: string;
		/** null when the site has no scan yet. */
		scanId: string | null;
		createdAt: string | null;
		scoringVersion: number | null;
		human: number | null;
		ai: number | null;
		technical: number | null;
		overall: number | null;
		/** Open (not marked done) issues of the latest scan; null when unknown. */
		openIssues: number | null;
	}>;
};

export type RecommendationsCard = {
	kind: 'recommendations';
	scanId: string;
	domain: string;
	steps: Array<{
		title: string;
		impact: 'high' | 'medium' | 'low';
		effort: 'low' | 'medium' | 'high';
		details: string;
	}>;
};

/**
 * The agent never starts a scan. It proposes one; the user presses the
 * button, which calls the existing POST /api/analyze (plan limits, daily caps
 * and the scan claim all apply there).
 */
export type ScanProposalCard = {
	kind: 'scan_proposal';
	url: string;
	domain: string;
	reason: string;
	/** Display only: whether the plan allows it. /api/analyze decides. */
	allowed: boolean;
	note: string | null;
};

/**
 * A proposal to fill a registered form (lib/agent/actions). The panel shows
 * the values, and nothing changes until the user presses Apply; the form is
 * never submitted for them. `requiresConfirmation` is always true and the UI
 * asks for confirmation whatever the payload says.
 */
export type FormActionCard = {
	kind: 'form_action';
	action: 'populate_form' | 'propose_rewrite_test';
	target: FormTarget;
	fields: Record<string, string>;
	reason: string;
	requiresConfirmation: true;
	/** For the rewrite form: the report it belongs to (verified as the user's). */
	scanId: string | null;
};

/** A link to one of the user's reports (ownership verified on the server). */
export type ReportLinkCard = {
	kind: 'report_link';
	scanId: string;
	domain: string;
	createdAt: string;
	reason: string;
};

export type AgentCard =
	| ScanSummaryCard
	| ScanHistoryCard
	| PortfolioCard
	| RecommendationsCard
	| ScanProposalCard
	| FormActionCard
	| ReportLinkCard;

// ─── Message parts (what a stored assistant message looks like in the UI) ───

export type ToolStatus = 'running' | 'done' | 'error';

export type DisplayPart =
	| { type: 'text'; text: string }
	| { type: 'tool'; id: string; name: string; label: string; status: ToolStatus; error?: string }
	| { type: 'card'; card: AgentCard };

export type DisplayMessage = {
	id: string;
	role: 'user' | 'assistant';
	parts: DisplayPart[];
	createdAt: string;
};

export type ConversationSummary = {
	id: string;
	title: string;
	updatedAt: string;
};

// ─── Streamed events (POST /api/agent/chat, one JSON object per line) ───────

export type AgentStreamEvent =
	| { type: 'conversation'; id: string; title: string }
	| { type: 'text'; text: string }
	| { type: 'tool_start'; id: string; name: string; label: string }
	| { type: 'tool_end'; id: string; ok: boolean; error?: string }
	| { type: 'card'; card: AgentCard }
	| { type: 'error'; message: string }
	| { type: 'done' };

// ─── Limits shared by the client and the server ────────────────────────────

/** Longest message a user may send. */
export const MAX_USER_MESSAGE_CHARS = 4000;
/** Longest conversation title. */
export const MAX_TITLE_CHARS = 120;

/** Suggested conversation starters (the UI sends `text` as the message). */
export const STARTERS: ReadonlyArray<{ key: string; label: string; text: string }> = [
	{ key: 'explain', label: 'Explain my latest report', text: 'Explain my latest scan report in plain words. What is working and what is not?' },
	{ key: 'next', label: 'What should I improve next?', text: 'What should I improve next on my website? Give me the top 3 changes, most important first.' },
	{ key: 'compare', label: 'Compare with my previous scan', text: 'Compare my latest scan with the previous one for the same site. What changed?' },
	{ key: 'ai', label: 'How do AI systems read my site?', text: 'How well can AI systems understand my website, and what is missing for them?' },
	{ key: 'people', label: 'Do visitors understand me?', text: 'Do first-time visitors understand what my business does? Where do they get confused?' },
];

/** Contextual entry points, e.g. /agent?scan=<id>&ask=explain_scan. */
export const CONTEXT_PROMPTS: Readonly<Record<string, string>> = {
	explain_scan: 'Explain this report in plain words. What is working and what is not?',
	fix_issue: 'Help me fix the most important issue in this report, step by step.',
	compare_scan: 'Compare this scan with my previous scan of the same site. What changed?',
	next: 'What should I improve next on my website? Top 3 changes, most important first.',
};
