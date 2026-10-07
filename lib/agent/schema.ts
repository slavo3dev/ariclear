// lib/agent/schema.ts
// A small validator for the subset of JSON Schema that Ari Agent's tool
// inputs use. The same schema object is sent to the model and used here, so
// what the model is told and what the server accepts never drift apart.
//
// The model's tool input is untrusted: it is checked here before any tool
// runs, whatever the model provider did or did not validate.

export type StringProp = {
	type: 'string';
	description?: string;
	minLength?: number;
	maxLength?: number;
	/** 'uuid' is checked with a regular expression. */
	format?: 'uuid';
	/** Allowed values (closed list). */
	enum?: readonly string[];
};
export type IntegerProp = {
	type: 'integer';
	description?: string;
	minimum?: number;
	maximum?: number;
};
export type ObjectSchema = {
	type: 'object';
	properties: Record<string, StringProp | IntegerProp>;
	required: string[];
	additionalProperties: false;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Validated = { ok: true; value: Record<string, string | number> } | { ok: false; error: string };

/** Check `raw` against `schema`. Unknown keys, wrong types and bounds fail. */
export function validateInput(schema: ObjectSchema, raw: unknown): Validated {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { ok: false, error: 'Input must be an object.' };
	}
	const input = raw as Record<string, unknown>;
	const value: Record<string, string | number> = {};

	for (const key of Object.keys(input)) {
		if (!(key in schema.properties)) return { ok: false, error: `Unknown field "${key}".` };
	}
	for (const key of schema.required) {
		if (input[key] === undefined || input[key] === null) {
			return { ok: false, error: `Missing field "${key}".` };
		}
	}
	for (const [key, prop] of Object.entries(schema.properties)) {
		const v = input[key];
		if (v === undefined || v === null) continue;
		if (prop.type === 'string') {
			if (typeof v !== 'string') return { ok: false, error: `"${key}" must be text.` };
			const s = v.trim();
			if (prop.minLength !== undefined && s.length < prop.minLength) {
				return { ok: false, error: `"${key}" is too short.` };
			}
			if (prop.maxLength !== undefined && s.length > prop.maxLength) {
				return { ok: false, error: `"${key}" is too long.` };
			}
			if (prop.format === 'uuid' && !UUID.test(s)) {
				return { ok: false, error: `"${key}" must be a scan id (a UUID).` };
			}
			if (prop.enum && s !== '' && !prop.enum.includes(s)) {
				return { ok: false, error: `"${key}" must be one of: ${prop.enum.join(', ')}.` };
			}
			// An optional string that is empty counts as not given.
			if (s === '' && !schema.required.includes(key)) continue;
			value[key] = s;
		} else {
			if (typeof v !== 'number' || !Number.isInteger(v)) {
				return { ok: false, error: `"${key}" must be a whole number.` };
			}
			if (prop.minimum !== undefined && v < prop.minimum) return { ok: false, error: `"${key}" is too small.` };
			if (prop.maximum !== undefined && v > prop.maximum) return { ok: false, error: `"${key}" is too large.` };
			value[key] = v;
		}
	}
	return { ok: true, value };
}
