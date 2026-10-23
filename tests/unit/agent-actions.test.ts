// Ari's form actions, page context and assistant UI state (pure modules):
// the action registry and its validators, page-context parsing, contextual
// suggestions, panel state, cross-window sync and the cost estimate.
import { describe, expect, it } from 'vitest';
import {
	FORM_REGISTRY,
	FORM_TARGETS,
	allowlistFormValues,
	overwrites,
	safeHttpUrl,
	validateFormFields,
	validateProposal,
} from '@/lib/agent/actions';
import { ISSUE_SUGGESTIONS, PAGE_SUGGESTIONS, REWRITE_SUGGESTIONS, parsePageContext, suggestionsFor } from '@/lib/agent/pageContext';
import {
	PANEL_DEFAULT_WIDTH,
	PANEL_MAX_WIDTH,
	PANEL_MIN_WIDTH,
	assistantRoute,
	clampWidth,
	initialPanelState,
	panelReducer,
} from '@/lib/agent/panelState';
import { parseSync, syncEffect } from '@/lib/agent/sync';
import { estimateCostUsd } from '@/lib/agent/cost';

const SCAN = '11111111-1111-4111-8111-111111111111';
const CONV = '44444444-4444-4444-8444-444444444444';

describe('action registry', () => {
	it('has exactly the three supported forms, each with fields and limits', () => {
		expect([...FORM_TARGETS]).toEqual(['scan_url', 'website_rewrite', 'brand_check']);
		expect(Object.keys(FORM_REGISTRY.scan_url.fields)).toEqual(['url']);
		expect(Object.keys(FORM_REGISTRY.website_rewrite.fields)).toEqual(['headline', 'subheadline', 'cta']);
		expect(FORM_REGISTRY.website_rewrite.fields.headline.max).toBe(200);
		expect(FORM_REGISTRY.brand_check.fields).toHaveProperty('instagram_handle');
		expect(FORM_REGISTRY.brand_check.fields).toHaveProperty('youtube_bio');
		for (const t of FORM_TARGETS) {
			for (const f of Object.values(FORM_REGISTRY[t].fields)) expect(f.max).toBeGreaterThan(0);
		}
	});

	it('safeHttpUrl accepts web addresses only', () => {
		expect(safeHttpUrl('example.com')).toBe('https://example.com/');
		expect(safeHttpUrl('example.com:8080/a')).toBe('https://example.com:8080/a');
		expect(safeHttpUrl('http://example.com')).toBe('http://example.com/');
		for (const bad of [
			'javascript:alert(1)',
			'JavaScript:alert(1)',
			'data:text/html,x',
			'file:///etc/passwd',
			'ftp://example.com',
			'mailto:a@b.co',
			'https://user:pw@example.com',
			'localhost',
			'',
		]) {
			expect(safeHttpUrl(bad)).toBeNull();
		}
	});

	it('validateFormFields rejects unknown forms, unknown fields, non-text and oversize values', () => {
		expect(validateFormFields('delete_account', { x: 'y' }).ok).toBe(false);
		expect(validateFormFields('website_rewrite', { headline: 'Hi', password: 'x' })).toEqual({
			ok: false,
			error: 'Unknown field "password".',
		});
		expect(validateFormFields('website_rewrite', { headline: 42 }).ok).toBe(false);
		expect(validateFormFields('website_rewrite', { headline: 'x'.repeat(201) }).ok).toBe(false);
		expect(validateFormFields('website_rewrite', { headline: '   ' }).ok).toBe(false);
		expect(validateFormFields('website_rewrite', ['headline']).ok).toBe(false);
		expect(validateFormFields('website_rewrite', { __proto__: 'x' } as unknown).ok).toBe(false);
		expect(validateFormFields('scan_url', { url: 'javascript:alert(1)' }).ok).toBe(false);
	});

	it('validateFormFields normalises URLs and strips control characters', () => {
		expect(validateFormFields('scan_url', { url: ' example.com ' })).toEqual({ ok: true, fields: { url: 'https://example.com/' } });
		expect(validateFormFields('website_rewrite', { headline: 'Fast\u0000 plumbing\u0007', cta: '' })).toEqual({
			ok: true,
			fields: { headline: 'Fast plumbing' },
		});
	});

	it('allowlistFormValues keeps only registered fields, cut to their limit', () => {
		expect(
			allowlistFormValues('website_rewrite', {
				headline: 'x'.repeat(300),
				password: 'secret',
				email: 'a@b.co',
				cta: 7,
			}),
		).toEqual({ headline: 'x'.repeat(200) });
		expect(allowlistFormValues('scan_url', null)).toEqual({});
	});

	it('overwrites lists fields where the user typed something different', () => {
		expect(overwrites({ headline: 'Mine', cta: '', subheadline: 'Same' }, { headline: 'New', cta: 'Go', subheadline: 'Same' })).toEqual([
			'headline',
		]);
	});

	it('validateProposal: known types only, rewrite tests only for the rewrite form, always needs confirmation', () => {
		expect(validateProposal({ type: 'populate_form', target: 'scan_url', fields: { url: 'example.com' } })).toEqual({
			ok: true,
			proposal: { type: 'populate_form', target: 'scan_url', fields: { url: 'https://example.com/' }, requiresConfirmation: true },
		});
		expect(validateProposal({ type: 'propose_rewrite_test', target: 'scan_url', fields: { url: 'example.com' } }).ok).toBe(false);
		expect(validateProposal({ type: 'submit_form', target: 'scan_url', fields: { url: 'example.com' } }).ok).toBe(false);
		const r = validateProposal({
			type: 'propose_rewrite_test',
			target: 'website_rewrite',
			fields: { headline: 'H' },
			requiresConfirmation: false,
		});
		expect(r.ok && r.proposal.requiresConfirmation).toBe(true);
	});
});

describe('parsePageContext', () => {
	it('keeps well-formed identifiers and registered form values only', () => {
		expect(
			parsePageContext({
				pageType: 'scan_report',
				route: '/scan/' + SCAN,
				scanId: SCAN,
				websiteDomain: 'Example.com',
				selectedIssueId: 'issue-0',
				formId: 'website_rewrite',
				formValues: { headline: 'Hello', token: 'abc' },
				actions: ['populate_form', 'populate_form', 'delete_everything'],
			}),
		).toEqual({
			pageType: 'scan_report',
			route: '/scan/' + SCAN,
			scanId: SCAN,
			websiteDomain: 'example.com',
			selectedIssueId: 'issue-0',
			formId: 'website_rewrite',
			formValues: { headline: 'Hello' },
			actions: ['populate_form'],
		});
	});

	it('drops malformed values and rejects unknown keys or page types', () => {
		const c = parsePageContext({
			pageType: 'dashboard',
			scanId: 'not-a-uuid',
			websiteDomain: 'http://evil/<script>',
			selectedIssueId: 'x'.repeat(500),
			formId: 'admin_panel',
			formValues: { url: 'x' },
			route: 'javascript:alert(1)',
		});
		expect(c).toMatchObject({ pageType: 'dashboard', scanId: null, websiteDomain: null, selectedIssueId: null, formId: null, formValues: null, route: '/' });
		expect(parsePageContext({ pageType: 'dashboard', userId: 'u-1' })).toBeNull();
		expect(parsePageContext({ pageType: 'admin' })).toBeNull();
		expect(parsePageContext('dashboard')).toBeNull();
		expect(parsePageContext(null)).toBeNull();
	});
});

describe('suggestionsFor', () => {
	it('uses the page list, issue questions first, and rewrite questions when that form is present', () => {
		expect(suggestionsFor(null)).toEqual([]);
		expect(suggestionsFor({ pageType: 'dashboard' })).toEqual(PAGE_SUGGESTIONS.dashboard);
		expect(suggestionsFor({ pageType: 'scan_report', selectedIssueId: 'issue-0', formId: 'website_rewrite' })).toEqual([
			...ISSUE_SUGGESTIONS,
			...PAGE_SUGGESTIONS.scan_report,
			...REWRITE_SUGGESTIONS,
		]);
	});

	it('never suggests AI Visibility (not measured)', () => {
		const all = Object.values(PAGE_SUGGESTIONS).flat().concat(ISSUE_SUGGESTIONS, REWRITE_SUGGESTIONS);
		for (const s of all) expect(s.text).not.toMatch(/visibility|chatgpt|perplexity|cited/i);
	});
});

describe('panel state', () => {
	it('clamps the width to the limits and 90% of the window', () => {
		expect(clampWidth(100)).toBe(PANEL_MIN_WIDTH);
		expect(clampWidth(5000)).toBe(PANEL_MAX_WIDTH);
		expect(clampWidth(500, 500)).toBe(450);
		expect(clampWidth(Number.NaN)).toBe(PANEL_DEFAULT_WIDTH);
		expect(initialPanelState('garbage').width).toBe(PANEL_DEFAULT_WIDTH);
		expect(initialPanelState('9999').width).toBe(PANEL_MAX_WIDTH);
		expect(initialPanelState(null)).toEqual({ open: false, width: PANEL_DEFAULT_WIDTH, contextCleared: false });
	});

	it('opens, closes, resizes and restores the context on a page change', () => {
		let s = initialPanelState(null);
		s = panelReducer(s, { type: 'open' });
		expect(s.open).toBe(true);
		s = panelReducer(s, { type: 'resize', width: 600, viewport: 1400 });
		expect(s.width).toBe(600);
		s = panelReducer(s, { type: 'clear_context' });
		expect(s.contextCleared).toBe(true);
		s = panelReducer(s, { type: 'page_changed' });
		expect(s).toEqual({ open: true, width: 600, contextCleared: false });
		s = panelReducer(s, { type: 'toggle' });
		expect(s.open).toBe(false);
	});

	it('is offered on the signed-in app pages, never on /agent', () => {
		for (const p of ['/dashboard', '/scan', `/scan/${SCAN}`, '/history', '/brand-awareness', '/pricing']) {
			expect(assistantRoute(p)).toBe(true);
		}
		for (const p of ['/agent', '/agent/x', '/', '/login', '/scanner', '/blog']) expect(assistantRoute(p)).toBe(false);
	});
});

describe('cross-window sync', () => {
	it('parses only well-formed messages', () => {
		expect(parseSync({ type: 'turn_start', conversationId: CONV, from: 'ui-1' })).toEqual({
			type: 'turn_start',
			conversationId: CONV,
			from: 'ui-1',
		});
		expect(parseSync({ type: 'turn_start', conversationId: 'x', from: 'ui-1' })).toBeNull();
		expect(parseSync({ type: 'eval', from: 'ui-1' })).toBeNull();
		expect(parseSync({ type: 'changed' })).toBeNull();
		expect(parseSync('changed')).toBeNull();
	});

	it('marks the open conversation busy, then reloads it when the other window finishes', () => {
		const start = parseSync({ type: 'turn_start', conversationId: CONV, from: 'other' })!;
		const end = parseSync({ type: 'turn_end', conversationId: CONV, from: 'other' })!;
		expect(syncEffect(start, 'me', CONV)).toEqual({ busy: true });
		expect(syncEffect(start, 'me', null)).toEqual({});
		expect(syncEffect(end, 'me', CONV)).toEqual({ busy: false, reloadConversation: true, reloadList: true });
		expect(syncEffect(end, 'me', null)).toEqual({ reloadList: true });
		expect(syncEffect(start, 'other', CONV)).toEqual({});
		expect(syncEffect({ type: 'changed', from: 'other' }, 'me', null)).toEqual({ reloadList: true });
	});
});

describe('estimateCostUsd', () => {
	it('prices Opus 5.5 tokens, with cache reads and writes at their own rates', () => {
		expect(
			estimateCostUsd('claude-opus-5-5', { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }),
		).toBe(4);
		expect(
			estimateCostUsd('claude-opus-5-5', {
				inputTokens: 10_000,
				outputTokens: 1_000,
				cacheReadTokens: 6_000,
				cacheWriteTokens: 2_000,
			}),
		).toBe(0.0392); // (2000*4 + 6000*0.2 + 2000*5 + 1000*20) / 1e6
	});

	it('returns null for an unknown model instead of guessing', () => {
		expect(estimateCostUsd('fake-1', { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBeNull();
	});
});

describe('applying a form proposal and undo (Phase 02.3)', async () => {
	const { applyFormProposal, undoFormProposal } = await import('@/lib/agent/actions');
	const form = (init: Record<string, string>) => {
		let values = { ...init };
		return {
			getValues: () => ({ ...values }),
			setValues: (v: Record<string, string>) => {
				values = { ...values, ...v };
			},
			read: () => values,
		};
	};

	it('fills empty fields at once and undo restores them', () => {
		const f = form({ headline: '', subheadline: '', cta: '' });
		const r = applyFormProposal(f, { headline: 'New headline', cta: 'Call now' }, false);
		expect(r.status).toBe('applied');
		expect(f.read()).toEqual({ headline: 'New headline', subheadline: '', cta: 'Call now' });
		if (r.status === 'applied') undoFormProposal(f, r.previous);
		expect(f.read()).toEqual({ headline: '', subheadline: '', cta: '' });
	});

	it('asks before replacing typed text and changes nothing until confirmed', () => {
		const f = form({ headline: 'Mine', cta: '' });
		const r = applyFormProposal(f, { headline: 'Ari', cta: 'Go' }, false);
		expect(r).toEqual({ status: 'needs_confirm', fields: ['headline'] });
		expect(f.read()).toEqual({ headline: 'Mine', cta: '' });
		const forced = applyFormProposal(f, { headline: 'Ari', cta: 'Go' }, true);
		expect(f.read()).toEqual({ headline: 'Ari', cta: 'Go' });
		if (forced.status === 'applied') undoFormProposal(f, forced.previous);
		expect(f.read()).toEqual({ headline: 'Mine', cta: '' });
	});

	it('undo leaves fields Ari did not change, even if edited after applying', () => {
		const f = form({ headline: '', subheadline: 'typed', cta: '' });
		const r = applyFormProposal(f, { headline: 'Ari' }, false);
		f.setValues({ subheadline: 'edited later' });
		if (r.status === 'applied') undoFormProposal(f, r.previous);
		expect(f.read()).toEqual({ headline: '', subheadline: 'edited later', cta: '' });
	});
});
