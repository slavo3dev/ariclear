// lib/ai/limits.ts
// SERVER ONLY. AI usage limits and request timeouts in one place, each
// overridable by an environment variable (see .env.example, "AI limits").
// Values outside the allowed range fall back to the default, so a typo in
// Vercel can never remove a limit.
//
// Why: before Phase 01 the GPT scan call had no timeout and no output cap
// (SDK default: 10 minutes, 2 retries), and paid scans had no daily cap, so
// one account could run Claude Opus scans without limit.

function intEnv(name: string, fallback: number, min: number, max: number): number {
	const raw = process.env[name];
	if (raw === undefined || raw.trim() === '') return fallback;
	const n = Number(raw);
	return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export type AiLimits = {
	/** OpenAI request timeout (ms) for the full scan and the rewrite tester. */
	openaiTimeoutMs: number;
	/** Retries the OpenAI SDK may make on transient errors. */
	openaiMaxRetries: number;
	/** Output cap for the GPT report (the JSON report is ~1.5-2.5k tokens). */
	scanMaxOutputTokens: number;
	/** Output cap for the rewrite tester. */
	rewriteMaxOutputTokens: number;
	/** Full scans (POST /api/analyze) per user per 24 h, any plan. */
	scansPerDay: number;
	/** Two-model (Claude) scans per user per 24 h; over it, GPT alone is used. */
	twoModelScansPerDay: number;
	/** Brand alignment checks per user per 24 h. */
	brandChecksPerDay: number;
};

export function aiLimits(): AiLimits {
	return {
		openaiTimeoutMs: intEnv('AI_OPENAI_TIMEOUT_MS', 60_000, 5_000, 240_000),
		openaiMaxRetries: intEnv('AI_OPENAI_MAX_RETRIES', 1, 0, 3),
		scanMaxOutputTokens: intEnv('AI_SCAN_MAX_OUTPUT_TOKENS', 4_000, 1_000, 16_000),
		rewriteMaxOutputTokens: intEnv('AI_REWRITE_MAX_OUTPUT_TOKENS', 1_500, 300, 8_000),
		scansPerDay: intEnv('AI_SCANS_PER_DAY', 50, 1, 10_000),
		twoModelScansPerDay: intEnv('AI_TWO_MODEL_SCANS_PER_DAY', 30, 0, 1_000),
		brandChecksPerDay: intEnv('AI_BRAND_CHECKS_PER_DAY', 20, 1, 1_000),
	};
}

export const DAY_MS = 24 * 60 * 60_000;
