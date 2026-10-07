// lib/agent/orchestrator.ts
// SERVER ONLY. The agent loop for one user message:
//   model call -> (tool calls -> executor -> results) -> model call ... -> answer
// It depends only on the AgentModel interface and the executor, so it is the
// same for every provider. It emits stream events for the UI and returns the
// new messages to save (append-only).

import { fence } from '@/lib/analysis/untrusted';
import { createLogger } from '@/lib/logger';
import { TOOLS } from './tools';
import { executeTool, toolResultText } from './executor';
import type { UserScope } from './services/scans';
import type { AgentStreamEvent, DisplayPart } from './types';
import {
	AgentModelError,
	type AgentModel,
	type ModelToolSpec,
	type NativeMessage,
} from './model/types';

const log = createLogger('agent');

/** A message to save in agent_messages, in order. */
export type NewMessage = {
	role: 'user' | 'assistant';
	content: unknown;
	display: DisplayPart[] | null;
	model: string | null;
	inputTokens: number | null;
	outputTokens: number | null;
	cacheReadTokens?: number | null;
	cacheWriteTokens?: number | null;
	/** Assistant rows only: this row asked for tools (results must follow). */
	hasToolCalls?: boolean;
};

export type RunResult = {
	/** Rows to save. Empty when the turn did not complete (see completeTurn). */
	messages: NewMessage[];
	/** True when the model gave a final answer (no pending tool calls). */
	complete: boolean;
	usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; steps: number };
};

/**
 * Only completed turns are saved. A turn that was stopped, failed or was
 * refused before the model's final answer is not saved at all, so a
 * conversation never holds a question without an answer or a tool call
 * without its results (which the next model call would reject), and the
 * history stays append-only and replayable.
 */
export function completeTurn(messages: NewMessage[], complete: boolean): NewMessage[] {
	return complete ? messages : [];
}

export const MODEL_TOOLS: ModelToolSpec[] = TOOLS.map((t) => ({
	name: t.name,
	description: t.description,
	inputSchema: t.inputSchema as unknown as Record<string, unknown>,
}));

const LABELS = new Map(TOOLS.map((t) => [t.name, t.label]));

export async function runAgent(opts: {
	model: AgentModel;
	scope: UserScope;
	system: string;
	history: NativeMessage[];
	/** Text blocks of the new user message: context first, then the question. */
	userTexts: string[];
	/** What the UI shows for the user message (the question only). */
	userDisplay: string;
	maxSteps: number;
	emit: (event: AgentStreamEvent) => void;
	signal?: AbortSignal;
}): Promise<RunResult> {
	const { model, scope, emit } = opts;
	const userMessage = model.userMessage(opts.userTexts);
	const conversation: NativeMessage[] = [...opts.history, userMessage];
	const messages: NewMessage[] = [
		{
			role: 'user',
			content: userMessage.content,
			display: [{ type: 'text', text: opts.userDisplay }],
			model: null,
			inputTokens: null,
			outputTokens: null,
		},
	];
	const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, steps: 0 };
	let complete = false;

	for (let step = 0; step < opts.maxSteps; step++) {
		const finalStep = step === opts.maxSteps - 1;
		const parts: DisplayPart[] = [];
		const onText = (delta: string) => {
			const last = parts[parts.length - 1];
			if (last?.type === 'text') last.text += delta;
			else parts.push({ type: 'text', text: delta });
			emit({ type: 'text', text: delta });
		};

		let turn;
		try {
			turn = await model.runTurn({
				system: opts.system,
				history: conversation,
				tools: MODEL_TOOLS,
				finalStep,
				onText,
				signal: opts.signal,
			});
		} catch (err) {
			const e = err instanceof AgentModelError ? err : new AgentModelError('Ari could not answer right now. Please try again.', 'provider_unknown');
			if (e.code === 'provider_aborted') log.info('turn stopped by the user', { step });
			else log.error('model call failed', { cause: e.code, step });
			emit({ type: 'error', message: e.message });
			break;
		}

		usage.steps += 1;
		usage.inputTokens += turn.usage.inputTokens;
		usage.outputTokens += turn.usage.outputTokens;
		usage.cacheReadTokens += turn.usage.cacheReadTokens;
		usage.cacheWriteTokens += turn.usage.cacheWriteTokens ?? 0;

		if (turn.stop === 'refusal') {
			log.warn('model refused', { cause: 'provider_refusal', step });
			// Not saved: the user can rephrase and the history stays clean.
			emit({ type: 'error', message: 'Ari cannot help with that request. Try asking about your website or scans.' });
			break;
		}
		if (turn.stop === 'max_tokens' && turn.toolCalls.length > 0) {
			// A tool call cut off mid-input must never run or be saved.
			emit({ type: 'error', message: 'Ari’s answer was cut off. Please ask again, more narrowly.' });
			break;
		}

		const assistantRow: NewMessage = {
			role: 'assistant',
			content: turn.assistant.content,
			display: parts,
			model: turn.model,
			inputTokens: turn.usage.inputTokens,
			outputTokens: turn.usage.outputTokens,
			cacheReadTokens: turn.usage.cacheReadTokens,
			cacheWriteTokens: turn.usage.cacheWriteTokens ?? 0,
			hasToolCalls: turn.toolCalls.length > 0,
		};
		conversation.push(turn.assistant);
		messages.push(assistantRow);

		if (turn.toolCalls.length === 0) {
			complete = true;
			break;
		}
		if (opts.signal?.aborted) break;

		// Run this turn's tool calls in parallel; return all results together.
		for (const call of turn.toolCalls) {
			const label = LABELS.get(call.name) ?? 'Working';
			parts.push({ type: 'tool', id: call.id, name: call.name, label, status: 'running' });
			emit({ type: 'tool_start', id: call.id, name: call.name, label });
		}
		const results = await Promise.all(
			turn.toolCalls.map(async (call) => {
				const result = await executeTool(scope, call.name, call.input);
				const part = parts.find((p) => p.type === 'tool' && p.id === call.id);
				if (part?.type === 'tool') {
					part.status = result.ok ? 'done' : 'error';
					if (!result.ok) part.error = result.error;
				}
				emit({ type: 'tool_end', id: call.id, ok: result.ok, ...(result.ok ? {} : { error: result.error }) });
				if (result.ok) {
					for (const card of result.cards ?? []) {
						parts.push({ type: 'card', card });
						emit({ type: 'card', card });
					}
				}
				return {
					id: call.id,
					content: fence('tool_result', toolResultText(result)),
					isError: !result.ok,
				};
			}),
		);

		const resultsMessage = model.toolResultsMessage(results);
		conversation.push(resultsMessage);
		messages.push({
			role: 'user',
			content: resultsMessage.content,
			display: null,
			model: null,
			inputTokens: null,
			outputTokens: null,
		});
	}

	return { messages: completeTurn(messages, complete), complete, usage };
}
