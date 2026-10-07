// tests/helpers/fakeDb.ts
// An in-memory stand-in for the parts of the Supabase query builder that
// lib/agent uses: from().select/insert/update/delete with eq, gte, lt, or
// (PostgREST "col.op.value,..." with is.null / lt / gt / eq), order, limit,
// single/maybeSingle, and count. Filters really filter, so
// ownership checks (eq('user_id', ...)) are exercised, not mocked away.

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export type FakeDb = ReturnType<typeof fakeDb>;

export function fakeDb(initial: Record<string, Row[]> = {}, opts: { failTables?: string[] } = {}) {
	const tables: Record<string, Row[]> = {};
	for (const [k, v] of Object.entries(initial)) tables[k] = v.map((r) => ({ ...r }));
	let seq = 0;
	let ids = 0;

	function from(table: string) {
		let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
		let payload: Row | Row[] | null = null;
		const filters: Filter[] = [];
		let order: { key: string; asc: boolean } | null = null;
		let limitN: number | null = null;
		let count = false;
		let head = false;

		const exec = async (single: 'no' | 'single' | 'maybe') => {
			if (opts.failTables?.includes(table)) {
				return { data: null, error: { code: 'XX000', message: 'boom' }, count: null };
			}
			const rows = (tables[table] ??= []);
			const match = () => rows.filter((r) => filters.every((f) => f(r)));
			let data: Row[] = [];
			if (op === 'insert') {
				const list = Array.isArray(payload) ? payload : [payload as Row];
				data = list.map((r) => ({
					id: `00000000-0000-4000-9000-${String(++ids).padStart(12, '0')}`,
					seq: ++seq,
					created_at: new Date(Date.now() + seq).toISOString(),
					updated_at: new Date(Date.now() + seq).toISOString(),
					...r,
				}));
				rows.push(...data);
			} else if (op === 'update') {
				data = match();
				for (const r of data) Object.assign(r, payload);
			} else if (op === 'delete') {
				data = match();
				tables[table] = rows.filter((r) => !data.includes(r));
			} else {
				data = match();
				if (order) {
					const { key, asc } = order;
					data = [...data].sort((a, b) => {
						const x = a[key] as string | number;
						const y = b[key] as string | number;
						return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
					});
				}
				if (limitN !== null) data = data.slice(0, limitN);
			}
			const copy = data.map((r) => ({ ...r }));
			if (count && head) return { data: null, error: null, count: copy.length };
			if (single !== 'no') {
				if (copy.length === 0) {
					return single === 'single'
						? { data: null, error: { code: 'PGRST116', message: 'no rows' } }
						: { data: null, error: null };
				}
				return { data: copy[0], error: null };
			}
			return { data: copy, error: null, count: count ? copy.length : null };
		};

		const api = {
			select(_cols?: string, o?: { count?: string; head?: boolean }) {
				if (o?.count) {
					count = true;
					head = Boolean(o.head);
				}
				return api;
			},
			insert(p: Row | Row[]) {
				op = 'insert';
				payload = p;
				return api;
			},
			update(p: Row) {
				op = 'update';
				payload = p;
				return api;
			},
			delete() {
				op = 'delete';
				return api;
			},
			eq(k: string, v: unknown) {
				filters.push((r) => r[k] === v);
				return api;
			},
			gte(k: string, v: string | number) {
				filters.push((r) => (r[k] as string | number) >= v);
				return api;
			},
			lt(k: string, v: string | number) {
				filters.push((r) => (r[k] as string | number) < v);
				return api;
			},
			or(expr: string) {
				const parts = expr.split(',').map((p) => {
					const [col, op, ...rest] = p.split('.');
					const val = rest.join('.');
					return (r: Row) => {
						const x = r[col] as string | number | null | undefined;
						if (op === 'is' && val === 'null') return x === null || x === undefined;
						if (x === null || x === undefined) return false;
						if (op === 'lt') return x < val;
						if (op === 'gt') return x > val;
						if (op === 'eq') return String(x) === val;
						throw new Error(`fakeDb: unsupported or() op ${op}`);
					};
				});
				filters.push((r) => parts.some((f) => f(r)));
				return api;
			},
			order(key: string, o?: { ascending?: boolean }) {
				order = { key, asc: o?.ascending !== false };
				return api;
			},
			limit(n: number) {
				limitN = n;
				return api;
			},
			single: () => exec('single'),
			maybeSingle: () => exec('maybe'),
			then<T>(resolve: (v: Awaited<ReturnType<typeof exec>>) => T, reject?: (e: unknown) => T) {
				return exec('no').then(resolve, reject);
			},
		};
		return api;
	}

	return { from, tables };
}

/** A saved scan row with sensible defaults. */
export function scanRow(over: Row = {}): Row {
	return {
		id: '11111111-1111-4111-8111-111111111111',
		user_id: 'user-a',
		domain: 'example.com',
		url: 'https://example.com/',
		created_at: '2026-11-20T10:00:00.000Z',
		overall_score: 58,
		human_score: 52,
		ai_score: 64,
		technical_score: 70,
		human_clarity_description: 'A plumbing company in Austin',
		human_value_prop: 'Fast emergency plumbing',
		human_audience: 'Homeowners in Austin',
		human_confusions: ['Which areas do you serve?'],
		ai_comprehension: 'Plumber in Austin, TX',
		ai_indexer_read: 'Local service business',
		ai_missing_keywords: ['emergency plumber austin'],
		suggested_headline: '24/7 plumbing in Austin',
		suggested_subheadline: null,
		suggested_cta: 'Call now',
		action_plan: [{ title: 'Add service areas', impact: 'high', effort: 'low', details: 'List the neighbourhoods.' }],
		issues: [{ id: 'issue-0', issue: 'No service area', whyItHurts: 'Visitors leave', fix: 'Add a list' }],
		checklist: [{ id: 'issue-0', label: 'No service area', checked: true }],
		suggestions: ['Add LocalBusiness JSON-LD'],
		...over,
	};
}
