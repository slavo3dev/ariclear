// /api/agent/*: sign-in, validation, plan-based daily caps, conversation
// ownership, streaming and persistence. Database and model are fakes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements } from '@/lib/entitlements';
import { fakeSupabase, jsonRequest, newUserId, type FakeUser } from '../helpers/supabase';
import { fakeDb, scanRow, type FakeDb } from '../helpers/fakeDb';
import type { AgentModel, NativeMessage } from '@/lib/agent/model/types';

let currentUser: FakeUser = null;
let db: FakeDb;
let currentEnt = resolveEntitlements(null, []);
let modelAvailable = true;
let seenHistory: NativeMessage[][] = [];

vi.mock('@/lib/supabase/auth/server', () => ({
	supabaseAriClearServer: vi.fn(async () => fakeSupabase(currentUser, { from: (t: string) => db.from(t) })),
}));
vi.mock('@/lib/supabase/admin', () => ({
	supabaseAriClearAdmin: () => ({ from: (t: string) => db.from(t) }),
}));
vi.mock('@/lib/entitlements.server', () => ({
	getEntitlements: vi.fn(async () => currentEnt),
}));
vi.mock('@/lib/agent/model', async (orig) => {
	const real = await orig<typeof import('@/lib/agent/model')>();
	const model: AgentModel = {
		provider: 'fake',
		model: 'fake-1',
		available: () => modelAvailable,
		async runTurn({ history, onText }) {
			seenHistory.push(structuredClone(history));
			onText('Hi there.');
			return {
				assistant: { role: 'assistant', content: [{ type: 'text', text: 'Hi there.' }] },
				toolCalls: [],
				stop: 'end',
				model: 'fake-1',
				usage: { inputTokens: 10, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 },
			};
		},
		userMessage: (texts) => ({ role: 'user', content: texts.map((text) => ({ type: 'text', text })) }),
		toolResultsMessage: (r) => ({ role: 'user', content: r }),
		historyFrom: (stored) => stored.map((m) => ({ role: m.role, content: m.content })),
	};
	return { ...real, getAgentModel: () => model };
});

const chat = (await import('@/app/api/agent/chat/route')).POST;
const list = (await import('@/app/api/agent/conversations/route')).GET;
const one = await import('@/app/api/agent/conversations/[id]/route');

const FUTURE = '2099-01-01T00:00:00Z';
const OTHER_CONV = '44444444-4444-4444-8444-444444444444';
const OTHER_SCAN = '55555555-5555-4555-8555-555555555555';

const send = (body: unknown) => chat(jsonRequest('http://localhost/api/agent/chat', body));
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function readStream(res: Response) {
	const text = await res.text();
	return text
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l));
}

beforeEach(() => {
	for (const k of Object.keys(process.env)) if (k.startsWith('AI_')) delete process.env[k];
	currentUser = { id: newUserId() };
	currentEnt = resolveEntitlements(null, []);
	modelAvailable = true;
	seenHistory = [];
	db = fakeDb({
		scans: [
			scanRow({ user_id: currentUser.id }),
			scanRow({ id: OTHER_SCAN, user_id: 'someone-else', domain: 'secret.com' }),
		],
		agent_conversations: [{ id: OTHER_CONV, user_id: 'someone-else', title: 'Not yours', updated_at: '2026-12-01' }],
		agent_messages: [],
	});
});

describe('POST /api/agent/chat', () => {
	it('401 without a session', async () => {
		currentUser = null;
		expect((await send({ message: 'hi' })).status).toBe(401);
	});

	it('400 for an empty, too long or malformed request', async () => {
		expect((await send({ message: '   ' })).status).toBe(400);
		expect((await send({ message: 'x'.repeat(4001) })).status).toBe(400);
		expect((await send({ message: 'hi', conversationId: 'abc' })).status).toBe(400);
		expect((await send({ message: 'hi', scanId: 12 })).status).toBe(400);
		expect((await send('not json')).status).toBe(400);
	});

	it('503 when the model is not configured', async () => {
		modelAvailable = false;
		const res = await send({ message: 'hi' });
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ error: 'Ari is not available right now.' });
	});

	it('streams the reply and saves the conversation for this user only', async () => {
		const res = await send({ message: 'How is my site?' });
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toContain('application/x-ndjson');
		const events = await readStream(res);
		expect(events[0]).toMatchObject({ type: 'conversation', title: 'How is my site?' });
		expect(events.slice(1)).toEqual([{ type: 'text', text: 'Hi there.' }, { type: 'done' }]);

		const mine = db.tables.agent_conversations.filter((c) => c.user_id === currentUser!.id);
		expect(mine).toHaveLength(1);
		const msgs = db.tables.agent_messages;
		expect(msgs.map((m) => [m.role, m.user_id, m.conversation_id])).toEqual([
			['user', currentUser!.id, mine[0].id],
			['assistant', currentUser!.id, mine[0].id],
		]);
		// The context block is saved with the message; the UI shows only the question.
		const userContent = msgs[0].content as Array<{ text: string }>;
		expect(userContent[0].text).toContain('<context>');
		expect(userContent[0].text).toContain('example.com');
		expect(userContent[1].text).toBe('How is my site?');
		expect(msgs[0].display).toEqual([{ type: 'text', text: 'How is my site?' }]);
	});

	it('continues a conversation with its full history', async () => {
		const first = await readStream(await send({ message: 'First' }));
		const id = first[0].id as string;
		await readStream(await send({ message: 'Second', conversationId: id }));
		expect(seenHistory[1]).toHaveLength(3); // user, assistant, new user
		expect(db.tables.agent_messages).toHaveLength(4);
	});

	it('404 for someone else’s conversation, and nothing is saved', async () => {
		const res = await send({ message: 'hi', conversationId: OTHER_CONV });
		expect(res.status).toBe(404);
		expect(db.tables.agent_messages).toHaveLength(0);
	});

	it('ignores a focus scan that is not the user’s', async () => {
		await readStream(await send({ message: 'Explain', scanId: OTHER_SCAN }));
		const userContent = db.tables.agent_messages[0].content as Array<{ text: string }>;
		expect(userContent[0].text).not.toContain(OTHER_SCAN);
		expect(userContent[0].text).not.toContain('secret.com');
	});

	it('applies the free daily cap and offers an upgrade', async () => {
		process.env.AI_AGENT_MESSAGES_PER_DAY_FREE = '1';
		expect((await send({ message: 'one' })).status).toBe(200);
		const res = await send({ message: 'two' });
		expect(res.status).toBe(429);
		expect(await res.json()).toMatchObject({ rateLimited: true, requiresUpgrade: true });
	});

	it('a rejected request (foreign or busy conversation) does not use a daily message', async () => {
		process.env.AI_AGENT_MESSAGES_PER_DAY_FREE = '1';
		expect((await send({ message: 'stray', conversationId: OTHER_CONV })).status).toBe(404);
		// The day's single message is still available.
		const first = await readStream(await send({ message: 'one' }));
		const id = first[0].id as string;
		// Busy: a claimed conversation refuses without counting.
		db.tables.agent_conversations.find((c) => c.id === id)!.turn_started_at = new Date().toISOString();
		expect((await send({ message: 'dup', conversationId: id })).status).toBe(409);
		db.tables.agent_conversations.find((c) => c.id === id)!.turn_started_at = null;
		// Now over the cap: 429, and the lock is released again.
		expect((await send({ message: 'two', conversationId: id })).status).toBe(429);
		expect(db.tables.agent_conversations.find((c) => c.id === id)!.turn_started_at).toBeNull();
	});

	it('uses the paid daily cap for paid plans', async () => {
		process.env.AI_AGENT_MESSAGES_PER_DAY_FREE = '1';
		process.env.AI_AGENT_MESSAGES_PER_DAY_PAID = '2';
		currentEnt = resolveEntitlements(
			{ tier: 'starter', websites_limit: null, plan_expires_at: FUTURE, is_comp: false, scans_used_total: 1 },
			['example.com'],
		);
		expect((await send({ message: 'one' })).status).toBe(200);
		expect((await send({ message: 'two' })).status).toBe(200);
		const third = await send({ message: 'three' });
		expect(third.status).toBe(429);
		expect(await third.json()).not.toHaveProperty('requiresUpgrade');
	});

	it('403 for free accounts when the free cap is set to 0', async () => {
		process.env.AI_AGENT_MESSAGES_PER_DAY_FREE = '0';
		const res = await send({ message: 'hi' });
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ requiresUpgrade: true });
	});

	it('409 when a conversation is full', async () => {
		const first = await readStream(await send({ message: 'First' }));
		const id = first[0].id as string;
		for (let i = 0; i < 200; i++) {
			db.tables.agent_messages.push({ id: `m${i}`, conversation_id: id, user_id: currentUser!.id, role: 'user', seq: 1000 + i });
		}
		expect((await send({ message: 'More', conversationId: id })).status).toBe(409);
	});

	it('503 with a clean message when the tables are missing', async () => {
		db = fakeDb({ scans: [] }, { failTables: ['agent_conversations'] });
		const res = await send({ message: 'hi' });
		expect(res.status).toBe(503);
		expect(JSON.stringify(await res.json())).not.toContain('boom');
	});
});

describe('POST /api/agent/chat: turn lock and page context', () => {
	it('409 while another turn of the same conversation is running; the lock is released after a turn', async () => {
		const first = await readStream(await send({ message: 'First' }));
		const id = first[0].id as string;
		const conv = () => db.tables.agent_conversations.find((c) => c.id === id)!;
		expect(conv().turn_started_at).toBeNull();

		conv().turn_started_at = new Date().toISOString(); // another window is answering
		const busy = await send({ message: 'Second', conversationId: id });
		expect(busy.status).toBe(409);
		expect(await busy.json()).toMatchObject({ busy: true });
		expect(db.tables.agent_messages).toHaveLength(2);

		conv().turn_started_at = new Date(Date.now() - 10 * 60_000).toISOString(); // stale (crashed) claim
		const third = await send({ message: 'Third', conversationId: id });
		expect(third.status).toBe(200);
		await readStream(third);
		expect(conv().turn_started_at).toBeNull();
	});

	it('two concurrent requests: one answers, the other gets 409', async () => {
		const first = await readStream(await send({ message: 'First' }));
		const id = first[0].id as string;
		const [a, b] = await Promise.all([
			send({ message: 'A', conversationId: id }),
			send({ message: 'B', conversationId: id }),
		]);
		expect([a.status, b.status].sort()).toEqual([200, 409]);
		await readStream(a.status === 200 ? a : b);
	});

	it('uses a verified page context and drops what is not the user’s', async () => {
		const mine = db.tables.scans.find((s) => s.user_id === currentUser!.id)!.id as string;
		await readStream(
			await send({
				message: 'Explain this',
				context: {
					pageType: 'scan_report',
					scanId: mine,
					selectedIssueId: 'issue-0',
					formId: 'website_rewrite',
					formValues: { headline: 'My headline', secret: 'nope' },
				},
			}),
		);
		const text = (db.tables.agent_messages[0].content as Array<{ text: string }>)[0].text;
		expect(text).toContain(mine);
		expect(text).toContain('issue-0');
		expect(text).toContain('My headline');
		expect(text).not.toContain('nope');

		await readStream(await send({ message: 'And this?', context: { pageType: 'scan_report', scanId: OTHER_SCAN, websiteDomain: 'secret.com' } }));
		const second = (db.tables.agent_messages[2].content as Array<{ text: string }>)[0].text;
		expect(second).not.toContain(OTHER_SCAN);
		expect(second).not.toContain('secret.com');
	});

	it('ignores a malformed page context instead of failing', async () => {
		const res = await send({ message: 'hi', context: { pageType: 'dashboard', userId: 'x' } });
		expect(res.status).toBe(200);
		await readStream(res);
	});
});

describe('agent diagnostics', () => {
	it('names the cause without leaking details, and hints at setup outside production', async () => {
		const { causeOf, unavailableResponse } = await import('@/lib/agent/chat');
		const { ServiceError, dbDiag } = await import('@/lib/agent/services/scans');
		expect(dbDiag({ code: 'PGRST205', message: 'Could not find the table public.agent_conversations' })).toBe('db_missing_table:PGRST205');
		expect(dbDiag({ code: '42703' })).toBe('db_missing_column:42703');
		expect(dbDiag({ code: '42501' })).toBe('db_permission:42501');
		expect(dbDiag({ message: 'TypeError: fetch failed' })).toBe('db_unreachable');
		expect(causeOf(new ServiceError('unavailable', 'x', 'db_missing_table:PGRST205'))).toBe('db_missing_table:PGRST205');

		const res = unavailableResponse('db_missing_table:PGRST205');
		expect(res.status).toBe(503);
		const body = await res.json();
		expect(body.error).toBe('Ari is not available right now.');
		expect(body.hint).toMatch(/migration/i);
		expect(JSON.stringify(body)).not.toMatch(/PGRST205|agent_conversations|supabase\.co/);

		vi.stubEnv('NODE_ENV', 'production');
		expect(await unavailableResponse('db_missing_table:PGRST205').json()).toEqual({ error: 'Ari is not available right now.' });
		vi.unstubAllEnvs();
	});
});

describe('/api/agent/conversations', () => {
	it('401 without a session', async () => {
		currentUser = null;
		expect((await list()).status).toBe(401);
		expect((await one.GET(new Request('http://x'), ctx(OTHER_CONV))).status).toBe(401);
	});

	it('lists, opens, renames and deletes only the user’s conversations', async () => {
		const first = await readStream(await send({ message: 'Hello Ari' }));
		const id = first[0].id as string;

		const listed = await (await list()).json();
		expect(listed.conversations.map((c: { id: string }) => c.id)).toEqual([id]);

		const opened = await (await one.GET(new Request('http://x'), ctx(id))).json();
		expect(opened.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);

		expect((await one.GET(new Request('http://x'), ctx(OTHER_CONV))).status).toBe(404);

		const patch = (cid: string, body: unknown) =>
			one.PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }), ctx(cid));
		expect((await patch(id, { title: '' })).status).toBe(400);
		expect((await patch(OTHER_CONV, { title: 'Mine now' })).status).toBe(404);
		expect(db.tables.agent_conversations.find((c) => c.id === OTHER_CONV)?.title).toBe('Not yours');
		expect((await (await patch(id, { title: 'Renamed' })).json()).conversation.title).toBe('Renamed');

		expect((await one.DELETE(new Request('http://x'), ctx(OTHER_CONV))).status).toBe(404);
		expect(db.tables.agent_conversations.some((c) => c.id === OTHER_CONV)).toBe(true);
		expect((await one.DELETE(new Request('http://x'), ctx(id))).status).toBe(200);
		expect(db.tables.agent_conversations.some((c) => c.id === id)).toBe(false);
	});
});
