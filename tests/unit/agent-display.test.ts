// Browser-side helpers: stream parsing, folding events into a reply, the
// link allow-list, and how saved rows become chat messages.
import { describe, expect, it } from 'vitest';
import { applyEvent, isAllowedLink, readEvents } from '@/lib/agent/display';
import { cleanTitle, toDisplayMessages } from '@/lib/agent/conversations';
import type { DisplayPart } from '@/lib/agent/types';

describe('readEvents', () => {
	it('parses complete lines and keeps the unfinished tail', () => {
		const { events, rest } = readEvents('{"type":"text","text":"a"}\n{"type":"done"}\n{"type":"te');
		expect(events).toEqual([{ type: 'text', text: 'a' }, { type: 'done' }]);
		expect(rest).toBe('{"type":"te');
	});

	it('skips malformed lines', () => {
		expect(readEvents('not json\n{"nope":1}\n{"type":"done"}\n').events).toEqual([{ type: 'done' }]);
	});
});

describe('applyEvent', () => {
	it('joins text deltas, tracks tool status and appends cards', () => {
		let parts: DisplayPart[] = [];
		parts = applyEvent(parts, { type: 'text', text: 'Hel' });
		parts = applyEvent(parts, { type: 'text', text: 'lo' });
		parts = applyEvent(parts, { type: 'tool_start', id: 't', name: 'get_latest_scan', label: 'Reading' });
		parts = applyEvent(parts, { type: 'tool_end', id: 't', ok: false, error: 'No scan' });
		parts = applyEvent(parts, { type: 'text', text: 'After' });
		expect(parts).toEqual([
			{ type: 'text', text: 'Hello' },
			{ type: 'tool', id: 't', name: 'get_latest_scan', label: 'Reading', status: 'error', error: 'No scan' },
			{ type: 'text', text: 'After' },
		]);
	});
});

describe('isAllowedLink', () => {
	it('allows only AriClear pages', () => {
		expect(isAllowedLink('/scan/11111111-1111-4111-8111-111111111111')).toBe(true);
		expect(isAllowedLink('/history')).toBe(true);
		expect(isAllowedLink('/pricing#plans')).toBe(true);
		expect(isAllowedLink('https://evil.example')).toBe(false);
		expect(isAllowedLink('//evil.example')).toBe(false);
		expect(isAllowedLink('/scan/../../api/x')).toBe(false);
		expect(isAllowedLink('javascript:alert(1)')).toBe(false);
		expect(isAllowedLink('/api/agent/chat')).toBe(false);
	});
});

describe('toDisplayMessages', () => {
	it('hides tool-result rows and merges one reply across tool rounds', () => {
		const rows = [
			{ id: '1', role: 'user' as const, display: [{ type: 'text' as const, text: 'q' }], created_at: 'a' },
			{ id: '2', role: 'assistant' as const, display: [{ type: 'text' as const, text: 'Looking' }], created_at: 'b' },
			{ id: '3', role: 'user' as const, display: null, created_at: 'c' },
			{ id: '4', role: 'assistant' as const, display: [{ type: 'text' as const, text: 'Answer' }], created_at: 'd' },
			{ id: '5', role: 'user' as const, display: [{ type: 'text' as const, text: 'next' }], created_at: 'e' },
		];
		const out = toDisplayMessages(rows);
		expect(out.map((m) => [m.role, m.parts.length])).toEqual([
			['user', 1],
			['assistant', 2],
			['user', 1],
		]);
	});

	it('cleans titles', () => {
		expect(cleanTitle('  hello\n  world ')).toBe('hello world');
		expect(cleanTitle('')).toBe('New conversation');
		expect(cleanTitle('x'.repeat(300))).toHaveLength(120);
	});
});
