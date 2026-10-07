// The Claude adapter: what it sends (model, limits, tools, fallback, caching)
// and how it reads a streamed reply. The network is a stub that returns a
// recorded-shape SSE stream; no real API call is made.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Captured = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
let captured: Captured[] = [];
let reply: () => Response;

function sse(events: Array<Record<string, unknown>>): Response {
	const text = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
	return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_test' } });
}

const toolTurn = () =>
	sse([
		{
			type: 'message_start',
			message: {
				id: 'msg_1',
				type: 'message',
				role: 'assistant',
				model: 'claude-opus-5-5',
				content: [],
				stop_reason: null,
				stop_sequence: null,
				usage: { input_tokens: 12, output_tokens: 1, cache_read_input_tokens: 300, cache_creation_input_tokens: 0 },
			},
		},
		{ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
		{ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc' } },
		{ type: 'content_block_stop', index: 0 },
		{ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
		{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Let me ' } },
		{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'check.' } },
		{ type: 'content_block_stop', index: 1 },
		{ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_latest_scan', input: {} } },
		{ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"domain":' } },
		{ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"example.com"}' } },
		{ type: 'content_block_stop', index: 2 },
		{ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 40 } },
		{ type: 'message_stop' },
	]);

beforeAll(() => {
	process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const headers: Record<string, string> = {};
			new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
			captured.push({ url: String(input), headers, body: JSON.parse(String(init?.body ?? '{}')) });
			return reply();
		}),
	);
});
afterAll(() => {
	vi.unstubAllGlobals();
	delete process.env.ANTHROPIC_API_KEY;
});
beforeEach(() => {
	captured = [];
	reply = toolTurn;
	delete process.env.ANTHROPIC_AGENT_MODEL;
});

const { anthropicAgentModel, DEFAULT_AGENT_MODEL } = await import('@/lib/agent/model/anthropic');
const { MODEL_TOOLS } = await import('@/lib/agent/orchestrator');
const { AgentModelError } = await import('@/lib/agent/model/types');

describe('Claude adapter', () => {
	it('sends the agreed request: Opus 5.5, limits, closed tools, fallback, caching', async () => {
		const model = anthropicAgentModel();
		const texts: string[] = [];
		const turn = await model.runTurn({
			system: 'SYSTEM',
			history: [model.userMessage(['ctx', 'hi'])],
			tools: MODEL_TOOLS,
			finalStep: false,
			onText: (d) => texts.push(d),
		});

		expect(DEFAULT_AGENT_MODEL).toBe('claude-opus-5-5');
		const req = captured[0];
		expect(req.url).toContain('/v1/messages');
		expect(req.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
		expect(req.body).toMatchObject({
			model: 'claude-opus-5-5',
			max_tokens: 8000,
			system: 'SYSTEM',
			stream: true,
			tool_choice: { type: 'auto' },
			thinking: { type: 'adaptive' },
			output_config: { effort: 'medium' },
			cache_control: { type: 'ephemeral' },
			fallbacks: 'default',
		});
		expect(req.body).not.toHaveProperty('temperature');
		const tools = req.body.tools as Array<Record<string, unknown>>;
		expect(tools.map((t) => t.name)).toEqual(MODEL_TOOLS.map((t) => t.name));
		expect(tools.every((t) => t.eager_input_streaming === true)).toBe(true);
		expect(req.body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'ctx' }, { type: 'text', text: 'hi' }] }]);

		expect(texts.join('')).toBe('Let me check.');
		expect(turn.stop).toBe('tool_use');
		expect(turn.toolCalls).toEqual([{ id: 'toolu_1', name: 'get_latest_scan', input: { domain: 'example.com' } }]);
		expect(turn.usage).toEqual({ inputTokens: 312, outputTokens: 40, cacheReadTokens: 300, cacheWriteTokens: 0 });
		// The thinking block is kept, with its signature, for replay.
		const content = turn.assistant.content as Array<Record<string, unknown>>;
		expect(content[0]).toMatchObject({ type: 'thinking', signature: 'sig-abc' });
	});

	it('forbids tool calls on the last step and honours ANTHROPIC_AGENT_MODEL', async () => {
		process.env.ANTHROPIC_AGENT_MODEL = 'claude-sonnet-5-5';
		const model = anthropicAgentModel();
		await model.runTurn({ system: 's', history: [model.userMessage(['q'])], tools: MODEL_TOOLS, finalStep: true, onText: () => {} });
		expect(captured[0].body).toMatchObject({ model: 'claude-sonnet-5-5', tool_choice: { type: 'none' } });
	});

	it('maps API errors to safe messages', async () => {
		reply = () =>
			new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down, org 123' } }), {
				status: 429,
				headers: { 'content-type': 'application/json' },
			});
		const model = anthropicAgentModel();
		const err = await model
			.runTurn({ system: 's', history: [model.userMessage(['q'])], tools: [], finalStep: false, onText: () => {} })
			.catch((e) => e);
		expect(err).toBeInstanceOf(AgentModelError);
		expect(err.message).toBe('Ari is busy right now. Please try again in a minute.');
		expect(err.message).not.toContain('org 123');
	});

	it('builds tool results and converts another provider’s history to text', () => {
		const model = anthropicAgentModel();
		expect(model.toolResultsMessage([{ id: 'a', content: 'x', isError: true }])).toEqual({
			role: 'user',
			content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x', is_error: true }],
		});
		const native = [{ type: 'thinking', thinking: '', signature: 's' }];
		expect(
			model.historyFrom([
				{ role: 'user', provider: 'anthropic', content: [{ type: 'text', text: 'q' }], text: 'q' },
				{ role: 'assistant', provider: 'anthropic', content: native, text: '' },
				{ role: 'assistant', provider: 'openai', content: { whatever: true }, text: 'old answer' },
				{ role: 'user', provider: 'openai', content: { tool: 1 }, text: '' },
			]),
		).toEqual([
			{ role: 'user', content: [{ type: 'text', text: 'q' }] },
			{ role: 'assistant', content: native },
			{ role: 'assistant', content: [{ type: 'text', text: 'old answer' }] },
		]);
	});
});
