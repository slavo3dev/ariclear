// lib/agent/actions.ts
// The controlled action registry for Ari Agent (Phase 02.2). Pure: used by
// the server (tools validate what the model proposes) and by the browser
// (the panel validates again before it touches a form).
//
// Ari can only PROPOSE changes to forms listed here, and only to the fields
// listed here. The user previews the values and presses Apply; the page's
// own React state is updated through the form's registered adapter, and
// the user can undo. Nothing is ever submitted automatically, no arbitrary
// field or DOM element can be targeted, and no billing, account or
// credential form is (or may be) registered.

import { MAX_BIO, MAX_HANDLE, PLATFORMS } from '@/lib/brand/alignment';

export const FORM_TARGETS = ['scan_url', 'website_rewrite', 'brand_check'] as const;
export type FormTarget = (typeof FORM_TARGETS)[number];

export type FieldSpec = { label: string; max: number; kind: 'text' | 'url' };

export type FormSpec = {
	label: string;
	/** Where the form lives, for an "Open" link when it is not on the page. */
	page: { label: string; path: string | null };
	fields: Record<string, FieldSpec>;
	/** Can the user run the form from a proposal (still only by clicking)? */
	runnable: boolean;
};

const brandFields: Record<string, FieldSpec> = {
	websiteUrl: { label: 'Website', max: 2048, kind: 'url' },
	businessName: { label: 'Business name', max: 200, kind: 'text' },
};
for (const p of PLATFORMS) {
	brandFields[`${p.key}_handle`] = { label: `${p.label} handle`, max: MAX_HANDLE, kind: 'text' };
	brandFields[`${p.key}_bio`] = { label: `${p.label} ${p.bioLabel.toLowerCase()}`, max: MAX_BIO, kind: 'text' };
}

export const FORM_REGISTRY: Record<FormTarget, FormSpec> = {
	scan_url: {
		label: 'Website scan',
		page: { label: 'the scan page', path: '/scan' },
		fields: { url: { label: 'Website URL', max: 2048, kind: 'url' } },
		runnable: false,
	},
	website_rewrite: {
		label: 'Rewrite tester',
		// Lives on each report page (/scan/<id>); the card links to its report.
		page: { label: 'the report', path: null },
		fields: {
			headline: { label: 'Headline', max: 200, kind: 'text' },
			subheadline: { label: 'Subheadline', max: 400, kind: 'text' },
			cta: { label: 'Call to action', max: 80, kind: 'text' },
		},
		runnable: true,
	},
	brand_check: {
		label: 'Brand alignment check',
		page: { label: 'Brand alignment', path: '/brand-awareness' },
		fields: brandFields,
		runnable: false,
	},
};

/** Action types the UI understands. */
export const ACTION_TYPES = ['populate_form', 'propose_scan', 'propose_rewrite_test', 'navigate_report'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const isFormTarget = (v: unknown): v is FormTarget =>
	typeof v === 'string' && (FORM_TARGETS as readonly string[]).includes(v);
export const isActionType = (v: unknown): v is ActionType =>
	typeof v === 'string' && (ACTION_TYPES as readonly string[]).includes(v);

/** http(s) only, no credentials in the URL; bare domains get https://. */
export function safeHttpUrl(raw: string): string | null {
	let v = raw.trim();
	if (!v) return null;
	if (/^(?:javascript|data|vbscript|file|blob|about|mailto|tel|ftp):/i.test(v)) return null;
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

// Control characters other than tab/newline are never written to a form.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export type FieldsResult = { ok: true; fields: Record<string, string> } | { ok: false; error: string };

/**
 * Validate proposed field values for a form: known target, known fields,
 * text only, within limits, URLs http(s). At least one field.
 */
export function validateFormFields(target: unknown, raw: unknown): FieldsResult {
	if (!isFormTarget(target)) return { ok: false, error: 'Unknown form.' };
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Fields must be an object.' };
	const spec = FORM_REGISTRY[target];
	const fields: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		const f = Object.prototype.hasOwnProperty.call(spec.fields, key) ? spec.fields[key] : undefined;
		if (!f) return { ok: false, error: `Unknown field "${key.slice(0, 40)}".` };
		if (typeof value !== 'string') return { ok: false, error: `"${f.label}" must be text.` };
		const v = value.replace(CONTROL, '').trim();
		if (!v) continue;
		if (v.length > f.max) return { ok: false, error: `"${f.label}" is longer than ${f.max} characters.` };
		if (f.kind === 'url') {
			const url = safeHttpUrl(v);
			if (!url) return { ok: false, error: `"${f.label}" must be a web address (http or https).` };
			fields[key] = url;
		} else {
			fields[key] = v;
		}
	}
	if (Object.keys(fields).length === 0) return { ok: false, error: 'No field values were proposed.' };
	return { ok: true, fields };
}

/**
 * Current form values for the page context: only registered fields, cut to
 * their limits. Anything else (passwords, emails, tokens...) is dropped.
 */
export function allowlistFormValues(target: FormTarget, raw: unknown): Record<string, string> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const spec = FORM_REGISTRY[target];
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		const f = Object.prototype.hasOwnProperty.call(spec.fields, key) ? spec.fields[key] : undefined;
		if (!f || typeof value !== 'string') continue;
		const v = value.replace(CONTROL, '').trim();
		if (v) out[key] = v.slice(0, f.max);
	}
	return out;
}

/**
 * Would applying `next` overwrite something the user typed? True when a
 * target field already has a different, non-empty value.
 */
export function overwrites(current: Record<string, string>, next: Record<string, string>): string[] {
	return Object.keys(next).filter((k) => (current[k] ?? '').trim() !== '' && current[k].trim() !== next[k]);
}

/** A form action proposal as carried by a card (validated on both sides). */
export type FormActionProposal = {
	type: 'populate_form' | 'propose_rewrite_test';
	target: FormTarget;
	fields: Record<string, string>;
	/** Always true: the UI asks the user, whatever the payload says. */
	requiresConfirmation: true;
};

/** Validate a whole proposal (the client re-checks every card it receives). */
export function validateProposal(raw: unknown): { ok: true; proposal: FormActionProposal } | { ok: false; error: string } {
	if (!raw || typeof raw !== 'object') return { ok: false, error: 'Invalid proposal.' };
	const p = raw as Record<string, unknown>;
	if (p.type !== 'populate_form' && p.type !== 'propose_rewrite_test') return { ok: false, error: 'Unknown action.' };
	if (p.type === 'propose_rewrite_test' && p.target !== 'website_rewrite') return { ok: false, error: 'Unknown action.' };
	const f = validateFormFields(p.target, p.fields);
	if (!f.ok) return f;
	return {
		ok: true,
		proposal: { type: p.type, target: p.target as FormTarget, fields: f.fields, requiresConfirmation: true },
	};
}

/** What a page registers for a form (see useAriForm); only these two calls are used. */
export type FormValuesAdapter = {
	getValues(): Record<string, string>;
	setValues(values: Record<string, string>): void;
};

export type ApplyResult =
	| { status: 'needs_confirm'; fields: string[] }
	| { status: 'applied'; previous: Record<string, string> };

/**
 * Apply validated proposal values to a registered form (after the user's
 * click). If that would replace text the user typed, nothing changes until
 * they confirm (`force`). Returns the previous values of the proposed fields
 * only, so Undo never touches fields Ari did not change.
 */
export function applyFormProposal(
	adapter: FormValuesAdapter,
	fields: Record<string, string>,
	force: boolean,
): ApplyResult {
	const before = adapter.getValues();
	const replaced = overwrites(before, fields);
	if (replaced.length > 0 && !force) return { status: 'needs_confirm', fields: replaced };
	const previous = Object.fromEntries(Object.keys(fields).map((k) => [k, before[k] ?? '']));
	adapter.setValues(fields);
	return { status: 'applied', previous };
}

/** Undo: put back the previous values of the fields that were applied. */
export function undoFormProposal(adapter: FormValuesAdapter, previous: Record<string, string>): void {
	adapter.setValues(previous);
}
