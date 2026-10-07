// lib/agent/cost.ts
// Estimated cost of an Ari Agent turn, for the `turn` log line and the
// owner's cost review. Estimates only: the provider's invoice is the truth.
//
// Prices per million tokens (Anthropic list prices, checked 2026-12-05):
//   Claude Opus 5.5: input $4, output $20, cache read $0.20, 5-minute cache
//   write $5 (1.25x input).
// Unknown models return null rather than a guess.

type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

const PRICES: Record<string, Price> = {
	'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export type TurnTokens = {
	/** All input tokens, including cache reads and writes. */
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
};

/** Estimated USD cost, or null when the model's price is unknown. */
export function estimateCostUsd(model: string, t: TurnTokens): number | null {
	const key = Object.keys(PRICES).find((k) => model === k || model.startsWith(`${k}-`));
	if (!key) return null;
	const p = PRICES[key];
	const uncached = Math.max(0, t.inputTokens - t.cacheReadTokens - t.cacheWriteTokens);
	const usd =
		(uncached * p.input + t.cacheReadTokens * p.cacheRead + t.cacheWriteTokens * p.cacheWrite + t.outputTokens * p.output) /
		1_000_000;
	return Math.round(usd * 10000) / 10000;
}
