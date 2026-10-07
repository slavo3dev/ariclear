// lib/agent/executor.ts
// SERVER ONLY. Runs one tool call for Ari Agent. Everything here holds
// whatever the model asked for:
//   * the tool must exist (unknown names are refused);
//   * the input is validated against the tool's schema;
//   * a per-user rate limit applies to tool calls;
//   * the tool runs with the user's own scope (RLS + user_id filters), so it
//     can only ever read that user's data;
//   * a time limit applies, and errors become short, safe messages.

import { rateLimit } from '@/lib/security/rateLimit';
import { createLogger, errorCode } from '@/lib/logger';
import { validateInput } from './schema';
import { findTool, type ToolOutput } from './tools';
import { ServiceError, type UserScope } from './services/scans';

const log = createLogger('agent-tool');

/** Tool calls per user per minute, across all conversations. */
export const TOOL_CALLS_PER_MINUTE = 40;
const TOOL_TIMEOUT_MS = 15_000;
/** Longest tool result sent to the model (characters of JSON). */
export const MAX_TOOL_RESULT_CHARS = 12_000;

export type ToolCallResult =
	| ({ ok: true } & ToolOutput)
	| { ok: false; error: string };

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
	return new Promise((resolve, reject) => {
		const t = setTimeout(() => reject(new ServiceError('unavailable', 'That took too long.')), ms);
		p.then(
			(v) => {
				clearTimeout(t);
				resolve(v);
			},
			(e) => {
				clearTimeout(t);
				reject(e);
			},
		);
	});
}

export async function executeTool(
	scope: UserScope,
	name: string,
	rawInput: unknown,
): Promise<ToolCallResult> {
	const tool = findTool(name);
	if (!tool) return { ok: false, error: `Unknown tool "${name.slice(0, 60)}".` };

	const input = validateInput(tool.inputSchema, rawInput);
	if (!input.ok) return { ok: false, error: `Invalid input: ${input.error}` };

	const limit = await rateLimit(`agent-tool:${scope.userId}`, TOOL_CALLS_PER_MINUTE, 60_000, { failClosed: true });
	if (!limit.ok) {
		return {
			ok: false,
			error: limit.storeUnavailable ? 'This information is not available right now.' : 'Too many tool calls. Wait a minute.',
		};
	}

	try {
		const out = await withTimeout(tool.run(scope, input.value), TOOL_TIMEOUT_MS);
		return { ok: true, ...out };
	} catch (err) {
		if (err instanceof ServiceError) {
			if (err.code === 'unavailable') log.error('tool unavailable', { tool: tool.name, cause: err.diag ?? 'unavailable' });
			return { ok: false, error: err.message };
		}
		log.error('tool failed', { tool: tool.name, code: errorCode(err) });
		return { ok: false, error: 'That information is not available right now.' };
	}
}

/** The tool result as the model sees it: JSON, capped in size. */
export function toolResultText(result: ToolCallResult): string {
	const json = JSON.stringify(result.ok ? result.data : { error: result.error });
	return json.length > MAX_TOOL_RESULT_CHARS
		? `${json.slice(0, MAX_TOOL_RESULT_CHARS)}… [truncated]`
		: json;
}
