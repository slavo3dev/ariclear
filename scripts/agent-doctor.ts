// scripts/agent-doctor.ts
// Read-only health check for Ari Agent: `pnpm agent:doctor`.
//
// Checks, each printed as OK / FAIL / WARN:
//   1. required env var NAMES are set (values are never printed);
//   2. agent tables are reachable with the service role;
//   3. the same tables are refused (or empty) for the anon key (RLS / grants);
//   4. Phase 02.2 columns exist: agent_conversations.turn_started_at,
//      agent_messages.cache_read_tokens and cache_write_tokens;
//   5. the configured Claude model answers GET /v1/models/<model>.
// Only SELECT ... LIMIT 1 and GET requests: nothing is written anywhere.
// Prints no secrets, no URLs, no row contents. Exits 1 when a check fails.
//
// Uses whichever env the shell provides (.env is loaded if present), so it
// can be pointed at a local Supabase by overriding the two Supabase vars.

type Status = 'OK' | 'FAIL' | 'WARN';
const results: Array<{ status: Status; check: string; detail: string }> = [];
const report = (status: Status, check: string, detail = '') => {
	results.push({ status, check, detail });
	console.log(`${status.padEnd(4)}  ${check}${detail ? ` (${detail})` : ''}`);
};

const env = (k: string) => (process.env[k] ?? '').trim();
const DEFAULT_MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 8000;

async function get(url: string, headers: Record<string, string>) {
	try {
		const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
		let body: unknown = null;
		try {
			body = await res.json();
		} catch {
			body = null;
		}
		return { status: res.status, body };
	} catch (err) {
		const name = err instanceof Error ? err.name : 'error';
		return { status: 0, body: { code: name === 'TimeoutError' ? 'timeout' : 'unreachable' } };
	}
}

/** Short, non-sensitive code from a PostgREST error body. */
function pgCode(body: unknown): string {
	const b = (body ?? {}) as { code?: unknown };
	return typeof b.code === 'string' ? b.code.slice(0, 16) : 'no_code';
}

function diag(status: number, body: unknown): string {
	if (status === 0) return pgCode(body) === 'timeout' ? 'db_unreachable:timeout' : 'db_unreachable';
	const code = pgCode(body);
	if (code === 'PGRST205' || code === '42P01') return `db_missing_table:${code}`;
	if (code === 'PGRST204' || code === '42703') return `db_missing_column:${code}`;
	if (code === '42501') return `db_permission:${code}`;
	return `http_${status}:${code}`;
}

async function main() {
	console.log('Ari Agent doctor (read-only)\n');

	// 1. Env var names.
	const required = [
		'NEXT_PUBLIC_SUPABASE_ARI_CLEAR_URL',
		'NEXT_PUBLIC_SUPABASE_ARI_CLEAR_ANON_KEY',
		'SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY',
		'ANTHROPIC_API_KEY',
	];
	for (const k of required) report(env(k) ? 'OK' : 'FAIL', `env ${k}`, env(k) ? 'set' : 'missing');
	const provider = (env('AGENT_PROVIDER') || 'anthropic').toLowerCase();
	report(provider === 'anthropic' ? 'OK' : 'FAIL', 'env AGENT_PROVIDER', provider === 'anthropic' ? 'anthropic' : 'unsupported value');
	const model = env('ANTHROPIC_AGENT_MODEL') || DEFAULT_MODEL;
	report('OK', 'agent model', env('ANTHROPIC_AGENT_MODEL') ? `${model} (from ANTHROPIC_AGENT_MODEL)` : `${model} (default)`);
	const shared = (env('UPSTASH_REDIS_REST_URL') && env('UPSTASH_REDIS_REST_TOKEN')) || env('SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY');
	report(shared ? 'OK' : 'WARN', 'rate-limit store', shared ? 'shared store configured' : 'memory only: agent requests are refused in production');

	// 2-4. Database.
	const base = env('NEXT_PUBLIC_SUPABASE_ARI_CLEAR_URL').replace(/\/$/, '');
	const service = env('SUPABASE_ARI_CLEAR_SERVICE_ROLE_KEY');
	const anon = env('NEXT_PUBLIC_SUPABASE_ARI_CLEAR_ANON_KEY');
	const asRole = (key: string) => ({ apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' });

	const tables: Array<{ table: string; columns: string[] }> = [
		{ table: 'agent_conversations', columns: ['turn_started_at'] },
		{ table: 'agent_messages', columns: ['cache_read_tokens', 'cache_write_tokens'] },
	];

	if (base && service) {
		for (const { table, columns } of tables) {
			const r = await get(`${base}/rest/v1/${table}?select=id&limit=1`, asRole(service));
			const tableOk = r.status === 200;
			report(tableOk ? 'OK' : 'FAIL', `table ${table} (service role)`, tableOk ? 'reachable' : diag(r.status, r.body));
			if (!tableOk) continue;
			for (const col of columns) {
				const c = await get(`${base}/rest/v1/${table}?select=${col}&limit=1`, asRole(service));
				report(c.status === 200 ? 'OK' : 'FAIL', `column ${table}.${col}`, c.status === 200 ? 'present' : diag(c.status, c.body));
			}
		}
		const scans = await get(`${base}/rest/v1/scans?select=scoring_version,analysis&limit=1`, asRole(service));
		report(scans.status === 200 ? 'OK' : 'WARN', 'columns scans.scoring_version, scans.analysis', scans.status === 200 ? 'present' : diag(scans.status, scans.body));
	} else {
		report('FAIL', 'database (service role)', 'skipped: Supabase URL or service role key missing');
	}

	if (base && anon) {
		for (const { table } of tables) {
			const r = await get(`${base}/rest/v1/${table}?select=id&limit=1`, asRole(anon));
			if (r.status === 401 || r.status === 403) report('OK', `table ${table} (anon)`, `refused (${diag(r.status, r.body)})`);
			else if (r.status === 200 && Array.isArray(r.body) && r.body.length === 0) report('OK', `table ${table} (anon)`, 'no rows visible (RLS)');
			else if (r.status === 200) report('FAIL', `table ${table} (anon)`, 'rows visible to anon');
			else report('WARN', `table ${table} (anon)`, diag(r.status, r.body));
		}
	} else {
		report('FAIL', 'database (anon)', 'skipped: Supabase URL or anon key missing');
	}

	// 5. Model.
	const key = env('ANTHROPIC_API_KEY');
	if (key) {
		const r = await get(`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, {
			'x-api-key': key,
			'anthropic-version': '2023-06-01',
		});
		const ok = r.status === 200;
		report(ok ? 'OK' : 'FAIL', `model ${model}`, ok ? 'available' : r.status === 0 ? 'provider unreachable' : `provider_${r.status}`);
	} else {
		report('FAIL', `model ${model}`, 'skipped: ANTHROPIC_API_KEY missing');
	}

	const failed = results.filter((r) => r.status === 'FAIL').length;
	const warned = results.filter((r) => r.status === 'WARN').length;
	console.log(`\n${failed ? 'FAIL' : 'OK'}: ${results.length} checks, ${failed} failed, ${warned} warnings.`);
	if (failed && results.some((r) => r.detail.startsWith('db_missing'))) {
		console.log('Hint: apply the agent migrations (20261204000000_ari_agent.sql, 20261205000000_scoring_v2_and_agent_turns.sql).');
	}
	process.exit(failed ? 1 : 0);
}

main().catch(() => {
	console.log('FAIL  doctor crashed (no details printed)');
	process.exit(1);
});
