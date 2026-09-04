// lib/agent/display.ts
// Pure helpers for the browser: read the NDJSON stream of /api/agent/chat
// and fold its events into the reply being shown. Same result as the saved
// `display` parts, so a reloaded conversation looks the same.

import type { AgentStreamEvent, DisplayPart } from './types';

/** Apply one stream event to the reply's parts (returns a new array). */
export function applyEvent(parts: DisplayPart[], event: AgentStreamEvent): DisplayPart[] {
	switch (event.type) {
		case 'text': {
			const last = parts[parts.length - 1];
			if (last?.type === 'text') {
				return [...parts.slice(0, -1), { type: 'text', text: last.text + event.text }];
			}
			return [...parts, { type: 'text', text: event.text }];
		}
		case 'tool_start':
			return [...parts, { type: 'tool', id: event.id, name: event.name, label: event.label, status: 'running' }];
		case 'tool_end':
			return parts.map((p) =>
				p.type === 'tool' && p.id === event.id
					? { ...p, status: event.ok ? 'done' : 'error', ...(event.error ? { error: event.error } : {}) }
					: p,
			);
		case 'card':
			return [...parts, { type: 'card', card: event.card }];
		default:
			return parts;
	}
}

/**
 * Split a growing NDJSON buffer into parsed events. Returns the events and
 * the unfinished tail to keep for the next chunk. Bad lines are skipped.
 */
export function readEvents(buffer: string): { events: AgentStreamEvent[]; rest: string } {
	const lines = buffer.split('\n');
	const rest = lines.pop() ?? '';
	const events: AgentStreamEvent[] = [];
	for (const line of lines) {
		if (!line.trim()) continue;
		try {
			const e = JSON.parse(line) as AgentStreamEvent;
			if (e && typeof e === 'object' && typeof e.type === 'string') events.push(e);
		} catch {
			// skip a malformed line
		}
	}
	return { events, rest };
}

/**
 * Links Ari may show: AriClear's own pages only. A reply can quote website
 * text, so any other target is shown as plain words.
 */
const ALLOWED_LINK = /^\/(?:scan\/[0-9a-f-]{36}|history|dashboard|pricing|scan|agent)(?:[?#][^\s]*)?$/i;

export function isAllowedLink(href: string): boolean {
	return ALLOWED_LINK.test(href);
}
