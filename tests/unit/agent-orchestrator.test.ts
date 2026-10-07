// The agent loop: tool rounds, untrusted fencing of tool results, step limit,
// refusals, cut-off tool calls and model errors. The model is a scripted fake
// that implements the provider-independent AgentModel interface.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements } from '@/lib/entitlements';
import { fakeDb, scanRow } from '../helpers/fakeDb';
import { newUserId } from '../helpers/supabase';
import type { AgentModel, ModelTurn, NativeMessage } from '@/lib/agent/model/types';
import type { AgentStreamEvent } from '@/lib/agent/types';

vi.mock('@/lib/entitlements.server', () => ({
	getEntitlements: vi.fn(async () => resolveEntitlements(null, [])),
}));

const { runAgent } = await import('@/lib/agent/orchestrator');
const { AgentModelError } = await import('@/lib/agent/model/types');

type Script = Array<Partial<ModelTurn> & { text?: string } | Error>;

function fakeModel(script: Script) {
	const calls: Array<{ history: NativeMessage[]; finalStep: boolean }> = [];
	const model: AgentModel = {
		provider: 'fake',
		model: 'fake-1',
		available: () => true,
		async runTurn({ history, finalStep, onText }) {
			calls.push({ history: structuredClone(history), finalStep });
			const step = script[calls.length - 1];
			if (!step) throw new Error('script exhausted');
			if (step instanceof Error) throw step;
			if (step.text) onText(step.text);
			return {
				assistant: { role: 'assistant', content: [{ t: step.text ?? '', calls: step.toolCalls ?? [] }] },
				toolCalls: step.toolCalls ?? [],
				stop: step.stop ?? (step.toolCalls?.length ? 'tool_use' : 'end'),
				model: 'fake-1',
				usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 20 },
			};
		},
		userMessage: (texts) => ({ role: 'user', content: texts }),
		toolResultsMessage: (results) => ({ role: 'user', content: results }),
		historyFrom: () => [],
	};
	return { model, calls };
}

let userId: string;
const SCAN = '11111111-1111-4111-8111-111111111111';

function run(model: AgentModel, maxSteps = 6) {
	const events: AgentStreamEvent[] = [];
	const db = fakeDb({ scans: [scanRow({ id: SCAN, user_id: userId })] });
	const promise = runAgent({
		model,
		scope: { userId, db: db as never },
		system: 'system',
		history: [],
		userTexts: ['<context>ctx</context>', 'How is my site?'],
		userDisplay: 'How is my site?',
		maxSteps,
		emit: (e) => events.push(e),
	});
	return { promise, events };
}

beforeEach(() => {
	userId = newUserId();
});

describe('runAgent', () => {
	it('answers without tools: saves the user and assistant messages', async () => {
		const { model } = fakeModel([{ text: 'Hello.' }]);
		const { promise, events } = run(model);
		const res = await promise;
		expect(events).toEqual([{ type: 'text', text: 'Hello.' }]);
		expect(res.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
		expect(res.messages[0].display).toEqual([{ type: 'text', text: 'How is my site?' }]);
		expect(res.messages[0].content).toEqual(['<context>ctx</context>', 'How is my site?']);
		expect(res.messages[1].display).toEqual([{ type: 'text', text: 'Hello.' }]);
		expect(res.usage).toMatchObject({ steps: 1, inputTokens: 100, outputTokens: 10 });
	});

	it('runs a tool round, fences the result as untrusted data, then answers', async () => {
		const { model, calls } = fakeModel([
			{ text: 'Let me look.', toolCalls: [{ id: 't1', name: 'get_latest_scan', input: {} }] },
			{ text: 'Your overall score is 58.' },
		]);
		const { promise, events } = run(model);
		const res = await promise;

		expect(events.map((e) => e.type)).toEqual(['text', 'tool_start', 'tool_end', 'card', 'text']);
		expect(events[2]).toEqual({ type: 'tool_end', id: 't1', ok: true });
		expect(res.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
		expect(res.messages[2].display).toBeNull(); // tool results are not shown as a message

		const results = calls[1].history[2].content as Array<{ id: string; content: string; isError: boolean }>;
		expect(results[0].id).toBe('t1');
		expect(results[0].isError).toBe(false);
		expect(results[0].content.startsWith('<untrusted_tool_result>')).toBe(true);
		expect(results[0].content).toContain(SCAN);

		const parts = res.messages[1].display!;
		expect(parts[1]).toMatchObject({ type: 'tool', id: 't1', status: 'done', label: 'Reading your latest scan' });
		expect(parts[2]).toMatchObject({ type: 'card', card: { kind: 'scan_summary', scanId: SCAN } });
	});

	it('returns tool failures to the model as errors, not crashes', async () => {
		const { model, calls } = fakeModel([
			{ toolCalls: [{ id: 't1', name: 'no_such_tool', input: {} }, { id: 't2', name: 'get_recommendations', input: { scan_id: 'x' } }] },
			{ text: 'Sorry.' },
		]);
		const { promise, events } = run(model);
		await promise;
		const results = calls[1].history[2].content as Array<{ isError: boolean; content: string }>;
		expect(results.map((r) => r.isError)).toEqual([true, true]);
		expect(events.filter((e) => e.type === 'tool_end').every((e) => e.type === 'tool_end' && !e.ok)).toBe(true);
	});

	it('stops at the step limit and forbids tools on the last step', async () => {
		const loop = { toolCalls: [{ id: 'x', name: 'get_scan_history', input: {} }] };
		const { model, calls } = fakeModel([loop, loop, { text: 'Done.' }]);
		const { promise } = run(model, 3);
		await promise;
		expect(calls.map((c) => c.finalStep)).toEqual([false, false, true]);
	});

	it('does not save a turn stopped after a tool round (no dangling tool call)', async () => {
		const controller = new AbortController();
		const { model } = fakeModel([
			{ toolCalls: [{ id: 't1', name: 'get_latest_scan', input: {} }] },
			new AgentModelError('Stopped.', 'provider_aborted'),
		]);
		const events: AgentStreamEvent[] = [];
		const db = fakeDb({ scans: [scanRow({ id: SCAN, user_id: userId })] });
		const res = await runAgent({
			model,
			scope: { userId, db: db as never },
			system: 'system',
			history: [],
			userTexts: ['q'],
			userDisplay: 'q',
			maxSteps: 6,
			emit: (e) => events.push(e),
			signal: controller.signal,
		});
		expect(res.complete).toBe(false);
		expect(res.messages).toEqual([]);
	});

	it('saves cache token counts on assistant rows and totals them', async () => {
		const { model } = fakeModel([{ text: 'Hello.' }]);
		const { promise } = run(model);
		const res = await promise;
		expect(res.complete).toBe(true);
		expect(res.messages[1]).toMatchObject({ role: 'assistant', cacheReadTokens: 50, cacheWriteTokens: 20, hasToolCalls: false });
		expect(res.usage).toMatchObject({ cacheReadTokens: 50, cacheWriteTokens: 20, steps: 1 });
	});

	it('does not save a refused turn', async () => {
		const { model } = fakeModel([{ text: '', stop: 'refusal' }]);
		const { promise, events } = run(model);
		const res = await promise;
		// Not saved at all: no unanswered question in the history.
		expect(res.messages).toEqual([]);
		expect(res.complete).toBe(false);
		expect(events.at(-1)).toMatchObject({ type: 'error' });
	});

	it('never runs a tool call cut off by max_tokens', async () => {
		const { model } = fakeModel([{ stop: 'max_tokens', toolCalls: [{ id: 't', name: 'get_latest_scan', input: {} }] }]);
		const { promise, events } = run(model);
		const res = await promise;
		expect(events.some((e) => e.type === 'tool_start')).toBe(false);
		expect(res.messages).toEqual([]);
	});

	it('reports a model failure with a safe message', async () => {
		const { model } = fakeModel([new AgentModelError('Ari is busy right now. Please try again in a minute.', 'claude_rate_limited')]);
		const { promise, events } = run(model);
		const res = await promise;
		expect(events).toEqual([{ type: 'error', message: 'Ari is busy right now. Please try again in a minute.' }]);
		expect(res.messages).toEqual([]);

		const other = fakeModel([new Error('socket hang up with secret details')]);
		const r2 = run(other.model);
		await r2.promise;
		expect(r2.events[0]).toEqual({ type: 'error', message: 'Ari could not answer right now. Please try again.' });
	});
});
