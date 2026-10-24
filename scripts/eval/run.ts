// scripts/eval/run.ts
// Scoring eval for scoring v2 (docs/architecture/SCORING-ENGINE.md).
//
// Measures three things:
//   * repeatability: the same page assessed N times. Scores are computed by
//     the rubric in code, so only the model's criterion ratings can move.
//     Reports mean, standard deviation (n-1), range per pillar, and flags a
//     run more than THRESHOLD points from the mean ("unstable").
//   * accuracy: each pillar's mean score against a labelled tier
//     (high >= 65, mid 40-64, low <= 39).
//   * discrimination: do better pages score higher? The share of correctly
//     ordered pairs of sites with different labels, and the gap between the
//     mean of "high" and "low" sites.
//
// Two sets:
//   --set=fixtures  labelled HTML pages in tests/fixtures/sites (labels.json),
//                   scored offline: no page fetch, fixture robots/sitemap.
//   --set=golden    live sites in scripts/eval/golden-urls.json (fetched once).
//
// Usage (repo root):
//   pnpm eval --set=fixtures            # 6 labelled fixtures x 3 runs (gpt-4o-mini)
//   pnpm eval --set=golden --only=ariclear,stripe --n=3
//   pnpm eval --set=golden --dry-run    # fetch + deterministic part only
//   pnpm eval --mode=combined           # two-model assessment (GPT + Claude)
//
// Needs OPENAI_API_KEY (and ANTHROPIC_API_KEY for --mode=combined); the pnpm
// script reads them from .env. Results: scripts/eval/results/<time>.json
// (gitignored). Costs money: gpt-4o-mini is about $0.002 per run;
// --mode=combined about $0.20-0.30 per run.
//
// Do not tune the rubric to make one site land in a tier: change the rubric
// only when the level descriptions are wrong for a whole class of pages.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	analysisFor,
	combinedAssessment,
	fetchPageResult,
	modelAssessment,
	preparePage,
	preparePageWithEvidence,
	ScanError,
	type PreparedPage,
} from '@/lib/analysis/runScan';
import { evidenceFromHtml, type SiteEvidence, type Tri } from '@/lib/analysis/siteEvidence';
import type { ScanAnalysis } from '@/lib/analysis/scanRow';

type Tier = 'low' | 'mid' | 'high';
type Pillar = 'human' | 'ai';
type Target = {
	name: string;
	url: string;
	kind: string;
	expect: { human?: Tier; ai?: Tier; overall?: Tier };
	load: () => Promise<PreparedPage>;
};
type Run = {
	human: number;
	ai: number;
	overall: number;
	technical: number;
	criteria: Record<string, number>;
	issues: number;
	removed: ScanAnalysis['review']['removed'];
	firstIssue: string | null;
};
type Stats = { mean: number; sd: number; min: number; max: number; range: number; maxDev: number };
type Result = {
	name: string;
	url: string;
	kind: string;
	expect: Target['expect'];
	status: 'ok' | 'fetch_failed' | 'model_failed' | 'dry_run';
	error?: string;
	deterministic?: { technical: number; aiDeterministicPoints: number };
	runs: Run[];
	stats?: { human: Stats; ai: Stats; overall: Stats };
	unstable: Array<'human' | 'ai' | 'overall'>;
	tiers?: { human: Tier; ai: Tier; overall: Tier };
};

// ─── args ──────────────────────────────────────────────────────────────────

function arg(name: string): string | undefined {
	const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
	if (!hit) return undefined;
	return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : 'true';
}

const N = Math.max(1, Number(arg('n')) || 3);
const THRESHOLD = Number(arg('threshold')) || 5;
const CONCURRENCY = Math.max(1, Number(arg('concurrency')) || 3);
const DRY_RUN = arg('dry-run') === 'true';
const MODE = arg('mode') === 'combined' ? 'combined' : 'gpt';
const SET = arg('set') === 'golden' ? 'golden' : 'fixtures';
const ONLY = arg('only')
	?.split(',')
	.map((s) => s.trim().toLowerCase())
	.filter(Boolean);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

// ─── stats ─────────────────────────────────────────────────────────────────

const round1 = (x: number) => Math.round(x * 10) / 10;

function stats(xs: number[]): Stats {
	const n = xs.length;
	const mean = xs.reduce((a, b) => a + b, 0) / n;
	const variance = n > 1 ? xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) : 0;
	const min = Math.min(...xs);
	const max = Math.max(...xs);
	return {
		mean: round1(mean),
		sd: round1(Math.sqrt(variance)),
		min,
		max,
		range: max - min,
		maxDev: round1(Math.max(...xs.map((x) => Math.abs(x - mean)))),
	};
}

const tierOf = (score: number): Tier => (score >= 65 ? 'high' : score >= 40 ? 'mid' : 'low');
const TIER_RANK: Record<Tier, number> = { low: 0, mid: 1, high: 2 };

// ─── targets ───────────────────────────────────────────────────────────────

function fixtureTargets(): Target[] {
	const dir = path.join(root, 'tests', 'fixtures', 'sites');
	const labels = JSON.parse(readFileSync(path.join(dir, 'labels.json'), 'utf8')) as {
		sites: Array<{
			file: string;
			url: string;
			kind: string;
			expect: { human: Tier; ai: Tier };
			side: { robots: Tri; sitemap: Tri; llms: Tri };
		}>;
	};
	return labels.sites.map((s) => ({
		name: s.file.replace(/\.html$/, ''),
		url: s.url,
		kind: s.kind,
		expect: s.expect,
		load: async () => {
			const html = readFileSync(path.join(dir, s.file), 'utf8');
			return preparePageWithEvidence(s.url, html, fixtureEvidence(html, s.url, s.side));
		},
	}));
}

/** Evidence for an offline fixture: HTML facts plus labelled side files. */
export function fixtureEvidence(html: string, url: string, side: { robots: Tri; sitemap: Tri; llms: Tri }): SiteEvidence {
	const base = evidenceFromHtml(html, { requestedUrl: url, finalUrl: url });
	return {
		...base,
		robots: { status: side.robots, blockedAnswerBots: [], blockedTrainingBots: [], allBlocked: false, sitemaps: [] },
		sitemap: { status: side.sitemap, source: side.sitemap === 'yes' ? 'sitemap.xml' : null },
		llmsTxt: { status: side.llms },
	};
}

function goldenTargets(): Target[] {
	const golden = JSON.parse(readFileSync(path.join(here, 'golden-urls.json'), 'utf8')) as {
		urls: Array<{ url: string; category: string; expect: Tier }>;
	};
	return golden.urls.map((g) => ({
		name: new URL(g.url).hostname.replace(/^www\./, ''),
		url: g.url,
		kind: g.category,
		expect: { overall: g.expect },
		load: async () => {
			const f = await fetchPageResult(g.url);
			return preparePage(g.url, f.body, f.finalUrl);
		},
	}));
}

// ─── one target ────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function assessOnce(page: PreparedPage): Promise<Run> {
	for (let attempt = 0; ; attempt++) {
		try {
			const assessment =
				MODE === 'combined'
					? await combinedAssessment(page)
					: await modelAssessment(page).then((r) => ({ text: r, reviews: [r] }));
			const a = analysisFor(page, assessment);
			return {
				human: a.scores.human,
				ai: a.scores.ai,
				overall: a.scores.overall,
				technical: a.scores.technical,
				criteria: Object.fromEntries([...a.breakdown.human, ...a.breakdown.ai].map((c) => [c.id, c.earned])),
				issues: a.issues.length,
				removed: a.review.removed,
				firstIssue: a.issues[0]?.issue ?? null,
			};
		} catch (err) {
			if (err instanceof ScanError && err.kind === 'rate_limited' && attempt < 3) {
				await sleep(5_000 * (attempt + 1));
				continue;
			}
			throw err;
		}
	}
}

async function evalTarget(t: Target): Promise<Result> {
	const base: Result = { name: t.name, url: t.url, kind: t.kind, expect: t.expect, status: 'ok', runs: [], unstable: [] };

	let page: PreparedPage;
	try {
		page = await t.load();
	} catch (err) {
		return { ...base, status: 'fetch_failed', error: (err as Error).message };
	}
	// The deterministic part needs no model: score with no reviews.
	const det = analysisFor(page, { text: emptyAssessment(), reviews: [] });
	base.deterministic = {
		technical: det.scores.technical,
		aiDeterministicPoints: round1(det.breakdown.ai.filter((c) => c.method === 'deterministic').reduce((a, c) => a + c.earned, 0)),
	};
	if (DRY_RUN) return { ...base, status: 'dry_run' };

	try {
		for (let i = 0; i < N; i++) base.runs.push(await assessOnce(page));
	} catch (err) {
		return { ...base, status: 'model_failed', error: (err as Error).message };
	}

	const s = {
		human: stats(base.runs.map((r) => r.human)),
		ai: stats(base.runs.map((r) => r.ai)),
		overall: stats(base.runs.map((r) => r.overall)),
	};
	return {
		...base,
		stats: s,
		unstable: (['human', 'ai', 'overall'] as const).filter((k) => s[k].maxDev > THRESHOLD),
		tiers: { human: tierOf(s.human.mean), ai: tierOf(s.ai.mean), overall: tierOf(s.overall.mean) },
	};
}

function emptyAssessment() {
	return {
		human: { whatItSeemsLike: '', oneSentenceValueProp: '', bestGuessAudience: '', confusions: [] },
		ai: { aiSummary: '', indexerRead: '', missingKeywords: [] },
		criteria: {} as never,
		issues: [],
		copy: { suggestedHeadline: '', suggestedSubheadline: '', suggestedCTA: '' },
		plan: { nextSteps: [] },
		prompts: { aiSeoPrompt: '' },
	};
}

// ─── metrics ───────────────────────────────────────────────────────────────

/** Accuracy: share of labelled pillar scores whose mean lands in the labelled tier. */
function accuracy(results: Result[]) {
	let hits = 0;
	let total = 0;
	const misses: string[] = [];
	for (const r of results) {
		if (!r.tiers) continue;
		for (const k of ['human', 'ai', 'overall'] as const) {
			const want = r.expect[k];
			if (!want) continue;
			total++;
			if (r.tiers[k] === want) hits++;
			else misses.push(`${r.name} ${k}: ${r.tiers[k]} (${r.stats![k].mean}), expected ${want}`);
		}
	}
	return { hits, total, rate: total ? round1((hits / total) * 100) : 0, misses };
}

/** Discrimination per pillar: correctly ordered pairs, and high-low gap. */
function discrimination(results: Result[], k: Pillar | 'overall') {
	const rows = results.filter((r) => r.stats && r.expect[k]);
	let ordered = 0;
	let pairs = 0;
	for (const a of rows) {
		for (const b of rows) {
			if (TIER_RANK[a.expect[k]!] <= TIER_RANK[b.expect[k]!]) continue;
			pairs++;
			if (a.stats![k].mean > b.stats![k].mean) ordered++;
		}
	}
	const mean = (t: Tier) => {
		const xs = rows.filter((r) => r.expect[k] === t).map((r) => r.stats![k].mean);
		return xs.length ? round1(xs.reduce((x, y) => x + y, 0) / xs.length) : null;
	};
	const hi = mean('high');
	const lo = mean('low');
	return {
		pairs,
		orderedPct: pairs ? round1((ordered / pairs) * 100) : null,
		highMean: hi,
		midMean: mean('mid'),
		lowMean: lo,
		gap: hi !== null && lo !== null ? round1(hi - lo) : null,
	};
}

// ─── report ────────────────────────────────────────────────────────────────

const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);
const cell = (st: Stats | undefined) => lpad(st ? `${st.mean} ±${st.sd} [${st.min}-${st.max}]` : '-', 20);

function printReport(results: Result[]) {
	console.log(`\n${pad('site', 26)}${lpad('human', 20)}${lpad('ai', 20)}${lpad('overall', 20)}${lpad('tech', 6)}  flags`);
	console.log('-'.repeat(120));
	for (const r of results) {
		const flags: string[] = [];
		if (r.status !== 'ok' && r.status !== 'dry_run') flags.push(`${r.status}: ${r.error}`);
		if (r.unstable.length) flags.push(`UNSTABLE ${r.unstable.join(',')}`);
		if (r.tiers) {
			for (const k of ['human', 'ai', 'overall'] as const) {
				if (r.expect[k] && r.tiers[k] !== r.expect[k]) flags.push(`${k} ${r.tiers[k]}≠${r.expect[k]}`);
			}
		}
		console.log(
			`${pad(r.name, 26)}${cell(r.stats?.human)}${cell(r.stats?.ai)}${cell(r.stats?.overall)}` +
				`${lpad(r.deterministic?.technical ?? '-', 6)}  ${flags.join('; ')}`,
		);
	}
	console.log('-'.repeat(120));
	if (DRY_RUN) return;
	const scored = results.filter((r) => r.stats);
	const avg = (k: 'human' | 'ai' | 'overall') =>
		scored.length ? round1(scored.reduce((a, r) => a + r.stats![k].sd, 0) / scored.length) : 0;
	const worst = (k: 'human' | 'ai' | 'overall') => scored.reduce((m, r) => Math.max(m, r.stats![k].range), 0);
	const acc = accuracy(results);
	console.log(
		`${scored.length} scored x ${N} runs (${MODE})\n` +
			`repeatability  mean sd: human ${avg('human')}  ai ${avg('ai')}  overall ${avg('overall')}\n` +
			`               max range: human ${worst('human')}  ai ${worst('ai')}  overall ${worst('overall')}\n` +
			`accuracy       ${acc.hits}/${acc.total} labelled tiers (${acc.rate}%)` +
			(acc.misses.length ? `\n               misses: ${acc.misses.join('; ')}` : ''),
	);
	for (const k of ['human', 'ai', 'overall'] as const) {
		const d = discrimination(results, k);
		if (!d.pairs) continue;
		console.log(
			`discrimination ${pad(k, 8)} ordered pairs ${d.orderedPct}% of ${d.pairs}; means high ${d.highMean ?? '-'} / mid ${d.midMean ?? '-'} / low ${d.lowMean ?? '-'}; high-low gap ${d.gap ?? '-'}`,
		);
	}
	const removed = scored.flatMap((r) => r.runs.map((x) => x.removed));
	const sum = (k: keyof ScanAnalysis['review']['removed']) => removed.reduce((a, x) => a + x[k], 0);
	console.log(
		`evidence rules over ${removed.length} runs: unverified quotes removed ${sum('unverifiedQuotes')}, absence claims dropped ${sum('absenceClaims')}, visual claims dropped ${sum('visualClaims') || 0}, "missing" keywords found on page ${sum('keywordsOnPage')}`,
	);
}

// ─── main ──────────────────────────────────────────────────────────────────

async function main() {
	const all = SET === 'golden' ? goldenTargets() : fixtureTargets();
	const targets = ONLY ? all.filter((t) => ONLY.some((o) => `${t.name} ${t.url}`.toLowerCase().includes(o))) : all;
	if (!targets.length) throw new Error('No targets match --only');
	if (!DRY_RUN && !process.env.OPENAI_API_KEY) {
		throw new Error('OPENAI_API_KEY is not set (the pnpm script reads it from .env).');
	}
	if (!DRY_RUN && MODE === 'combined' && !process.env.ANTHROPIC_API_KEY) {
		throw new Error('ANTHROPIC_API_KEY is not set (needed for --mode=combined).');
	}
	console.log(
		DRY_RUN
			? `Dry run (${SET}): ${targets.length} targets, deterministic part only.`
			: `Scoring ${targets.length} ${SET} targets x ${N} runs (${MODE}).`,
	);

	const results: Result[] = new Array(targets.length);
	let next = 0;
	let done = 0;
	const worker = async () => {
		while (next < targets.length) {
			const i = next++;
			results[i] = await evalTarget(targets[i]);
			done++;
			process.stdout.write(`\r${done}/${targets.length} done`);
		}
	};
	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));
	process.stdout.write('\n');

	printReport(results);

	if (!DRY_RUN) {
		const dir = path.join(here, 'results');
		mkdirSync(dir, { recursive: true });
		const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${SET}.json`);
		writeFileSync(
			file,
			JSON.stringify(
				{
					ranAt: new Date().toISOString(),
					set: SET,
					mode: MODE,
					n: N,
					threshold: THRESHOLD,
					accuracy: accuracy(results),
					discrimination: {
						human: discrimination(results, 'human'),
						ai: discrimination(results, 'ai'),
						overall: discrimination(results, 'overall'),
					},
					results,
				},
				null,
				2,
			),
		);
		console.log(`\nSaved ${path.relative(process.cwd(), file)}`);
	}
}

main().catch((err) => {
	console.error((err as Error).message);
	process.exit(1);
});
