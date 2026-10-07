// lib/analysis/runScan.ts
// SERVER ONLY. The full-scan pipeline (scoring v2), shared by /api/analyze
// (a user's scan) and /api/cron/rescan (scheduled re-scans):
//
//   fetch page ONCE (SSRF-safe)
//   -> site evidence (JSON-LD, meta, headings, canonical, robots directives,
//      robots.txt, sitemap, llms.txt; lib/analysis/siteEvidence)
//   -> deterministic technical checks from that evidence
//   -> model assessment: criteria ratings with quotes, issues, text; the
//      model gets the page text AND the verified facts, fenced as untrusted
//   -> scores computed in code by the rubric (lib/scoring/rubric), quotes
//      verified against the page, unsupported findings removed
//      (lib/analysis/scanRow buildAnalysis).
//
// The assessment is GPT alone, or for Legion plans (the caller decides, see
// hasTwoModelScan in lib/entitlements) two independent reviews (GPT and
// Claude) whose verified ratings are averaged per criterion, with Claude
// merging the text. SCAN_MODE=single or a missing Anthropic key forces GPT
// alone. The homepage demo does not use this file.
// Saving is the caller's job (recordScan), because the caller owns the
// plan limits.

import OpenAI from 'openai';
import { extractPageContent, unscorableReason, type ExtractedPage } from '@/lib/analysis/extractPage';
import { fence } from '@/lib/analysis/untrusted';
import { INSTRUCTIONS, REPORT_SCHEMA } from '@/lib/analysis/reportPrompt';
import {
	claudeConfigured,
	claudeErrorCode,
	claudeReview,
	mergeReviews,
} from '@/lib/analysis/claudeScan';
import { DISAGREE_AT, scoreGap, type ReviewScores } from '@/lib/analysis/combineReports';
import {
	buildAnalysis,
	isModelAssessment,
	sanitizeAssessment,
	scanRowFromAnalysis,
	verifyRatings,
	type ModelAssessment,
	type ReviewCoverage,
	type ScanAnalysis,
} from '@/lib/analysis/scanRow';
import { gatherSiteEvidence, verifiedFacts, type SiteEvidence } from '@/lib/analysis/siteEvidence';
import { technicalReportFromEvidence } from '@/lib/analysis/technicalChecks';
import { pageText, type PageText } from '@/lib/analysis/evidenceCheck';
import { scorePage } from '@/lib/scoring/rubric';
import { describeFetchFailure, describeUnscorablePage } from '@/lib/analysis/fetchFailure';
import { safeFetch, UnsafeUrlError } from '@/lib/security/safeFetch';
import { createLogger, errorCode } from '@/lib/logger';
import { aiLimits } from '@/lib/ai/limits';

const log = createLogger('run-scan');

let openai: OpenAI | null = null;
function client(): OpenAI {
	const limits = aiLimits();
	openai ??= new OpenAI({
		apiKey: process.env.OPENAI_API_KEY,
		timeout: limits.openaiTimeoutMs,
		maxRetries: limits.openaiMaxRetries,
	});
	return openai;
}

/** A failure with a message that is safe to show the user. */
export class ScanError extends Error {
	readonly kind: 'url' | 'fetch' | 'model' | 'rate_limited';
	readonly status: number;
	constructor(message: string, kind: ScanError['kind'], status: number) {
		super(message);
		this.name = 'ScanError';
		this.kind = kind;
		this.status = status;
	}
}

export type ScanOutput = {
	analysis: ScanAnalysis;
	scores: ScanAnalysis['scores'];
	/** Row for record_scan(): report columns, technical score, v2 columns. */
	row: Record<string, unknown>;
};

/** Characters of visible text the model reviews. Longer pages are truncated. */
export const REVIEW_CHARS = 12_000;

/** A fetched page, ready for analysis. */
export type PreparedPage = {
	url: string;
	html: string;
	finalUrl: string;
	evidence: SiteEvidence;
	/** The page as the model reads it (fenced by the caller). */
	input: string;
	/** Full visible text, for quote verification. */
	text: PageText;
	coverage: ReviewCoverage;
};

function fullPageText(p: ExtractedPage): PageText {
	return pageText([p.title, p.metaDescription, p.ogDescription, p.h1, ...p.h2s, ...p.nav, p.bodySnippet]);
}

/** Evidence, model input and verification text for one fetched page. */
export async function preparePage(url: string, html: string, finalUrl: string): Promise<PreparedPage> {
	const evidence = await gatherSiteEvidence(html, { requestedUrl: url, finalUrl });
	return preparePageWithEvidence(url, html, evidence);
}

/** Same, with evidence already gathered (evals and tests use fixture evidence). */
export function preparePageWithEvidence(url: string, html: string, evidence: SiteEvidence): PreparedPage {
	const finalUrl = evidence.finalUrl;
	const full = extractPageContent(html, { maxBodyChars: 200_000 });
	const reviewed = extractPageContent(html, { maxBodyChars: REVIEW_CHARS });
	const coverage: ReviewCoverage = {
		reviewedChars: reviewed.bodySnippet.length,
		totalChars: full.bodySnippet.length,
		truncated: full.bodySnippet.length > reviewed.bodySnippet.length,
	};
	const input = [
		JSON.stringify(reviewed, null, 2),
		'VERIFIED FACTS (measured by code):',
		verifiedFacts(evidence),
		coverage.truncated
			? `Visible text: truncated. You were given the first ${coverage.reviewedChars} of ${coverage.totalChars} characters.`
			: 'Visible text: complete (not truncated).',
	].join('\n');
	return { url, html, finalUrl, evidence, input, text: fullPageText(full), coverage };
}

/**
 * One GPT assessment of a prepared page (strict JSON schema). Exported for
 * the eval (scripts/eval/run.ts), which assesses the same page several times.
 */
export async function modelAssessment(page: PreparedPage): Promise<ModelAssessment> {
	let completion;
	try {
		completion = await client().chat.completions.create({
			model: 'gpt-4o-mini',
			messages: [
				{ role: 'system', content: INSTRUCTIONS },
				{ role: 'user', content: `URL: ${page.url}\n\n${fence('page', page.input)}` },
			],
			response_format: {
				type: 'json_schema',
				json_schema: { name: 'ariclear_assessment', strict: true, schema: REPORT_SCHEMA },
			},
			temperature: 0.15,
			max_tokens: aiLimits().scanMaxOutputTokens,
		});
	} catch (err) {
		const e = err as { status?: number; code?: string };
		if (e?.status === 429 || e?.code === 'rate_limit_exceeded') {
			throw new ScanError('Rate limit reached. Please wait a moment and try again.', 'rate_limited', 429);
		}
		log.error('model call failed', { code: errorCode(err) });
		throw new ScanError('Server error while analyzing the URL.', 'model', 500);
	}

	const outputText = completion.choices[0]?.message?.content?.trim();
	if (!outputText) throw new ScanError('Empty AI response.', 'model', 500);

	let parsed: unknown;
	try {
		parsed = JSON.parse(outputText);
	} catch {
		log.error('model returned invalid JSON');
		throw new ScanError('AI returned invalid JSON.', 'model', 500);
	}
	if (!isModelAssessment(parsed)) {
		log.error('model returned an unexpected shape');
		throw new ScanError('AI returned unexpected response shape.', 'model', 500);
	}
	return sanitizeAssessment(parsed);
}

/**
 * Fetch a page the way a scan does (SSRF-safe, same User-Agent).
 * Throws ScanError with a user-safe message, also when the page loaded but
 * cannot be scored (a bot-check page, or no readable text), so such a page
 * is never scored, saved or counted against the plan.
 */
export async function fetchPageResult(url: string): Promise<{ body: string; finalUrl: string }> {
	try {
		const res = await safeFetch(url, {
			headers: {
				'User-Agent': 'AriClearBot/1.0 (+https://ariclear.com)',
				Accept: 'text/html',
			},
		});
		if (!res.ok) {
			throw new ScanError(describeFetchFailure(res.status).message, 'fetch', 400);
		}
		const reason = unscorableReason(res.body, extractPageContent(res.body));
		if (reason) {
			throw new ScanError(describeUnscorablePage(reason).message, 'fetch', 422);
		}
		return { body: res.body, finalUrl: res.finalUrl };
	} catch (e) {
		if (e instanceof ScanError) throw e;
		if (e instanceof UnsafeUrlError) throw new ScanError(e.message, 'url', 400);
		throw new ScanError('Could not reach that URL.', 'fetch', 400);
	}
}

/** The page body only (brand check, rewrite tester). */
export async function fetchPage(url: string): Promise<string> {
	return (await fetchPageResult(url)).body;
}

export type Assessment = {
	/** The report whose text the user sees. */
	text: ModelAssessment;
	/** Every independent review that succeeded (1 or 2). */
	reviews: ModelAssessment[];
	/** True when Claude merged both reviews into the final text. */
	merged: boolean;
	/** Each reviewer's own scores (for logs and evals). */
	reviewScores: { gpt?: ReviewScores; claude?: ReviewScores };
};

function reviewScores(page: PreparedPage, r: ModelAssessment): ReviewScores {
	const s = scorePage(page.evidence, [verifyRatings(r, page.text)]);
	return { human: s.human, ai: s.ai };
}

/**
 * The two-model assessment. Exported for the eval.
 *   1. GPT and Claude review the same page independently, in parallel.
 *   2. Scores = rubric over both reviews' verified ratings (in code).
 *   3. Claude writes the final text from both reviews and the page.
 * Fallbacks, so a scan never fails because of one model:
 *   one review fails  -> the other review alone;
 *   the merge fails   -> Claude's review text.
 * Only if both reviews fail does the scan fail (with GPT's error).
 */
export async function combinedAssessment(page: PreparedPage): Promise<Assessment> {
	const [gpt, claude] = await Promise.allSettled([modelAssessment(page), claudeReview(page.url, page.input)]);

	if (gpt.status === 'fulfilled' && claude.status === 'rejected') {
		log.warn('claude review failed, using gpt only', { code: claudeErrorCode(claude.reason) });
		return { text: gpt.value, reviews: [gpt.value], merged: false, reviewScores: { gpt: reviewScores(page, gpt.value) } };
	}
	if (gpt.status === 'rejected' && claude.status === 'fulfilled') {
		log.warn('gpt review failed, using claude only', { code: errorCode(gpt.reason) });
		return {
			text: claude.value,
			reviews: [claude.value],
			merged: false,
			reviewScores: { claude: reviewScores(page, claude.value) },
		};
	}
	if (gpt.status === 'rejected' || claude.status === 'rejected') {
		const claudeCode = claude.status === 'rejected' ? claudeErrorCode(claude.reason) : undefined;
		log.warn('both reviews failed', { claude: claudeCode });
		throw gpt.status === 'rejected' ? gpt.reason : new ScanError('Server error while analyzing the URL.', 'model', 500);
	}

	const a = gpt.value;
	const b = claude.value;
	const scores = { gpt: reviewScores(page, a), claude: reviewScores(page, b) };
	const both = scorePage(page.evidence, [verifyRatings(a, page.text), verifyRatings(b, page.text)]);
	const gap = scoreGap(scores.gpt, scores.claude);
	// Scores only: nothing that identifies the user or the site.
	if (gap >= DISAGREE_AT) {
		log.warn('reviewers disagree', {
			gap,
			gptHuman: scores.gpt.human,
			gptAi: scores.gpt.ai,
			claudeHuman: scores.claude.human,
			claudeAi: scores.claude.ai,
		});
	}

	let text = b;
	let merged = false;
	try {
		text = await mergeReviews(page.url, page.input, a, b, { human: both.human, ai: both.ai });
		merged = true;
	} catch (err) {
		log.warn('merge failed, using claude review text', { code: claudeErrorCode(err) });
	}
	return { text, reviews: [a, b], merged, reviewScores: scores };
}

/**
 * Kill switch for the two-model scan: SCAN_MODE=single turns it off (GPT
 * only) without a deploy; so does a missing ANTHROPIC_API_KEY.
 */
function twoModelScanEnabled(): boolean {
	return process.env.SCAN_MODE !== 'single' && claudeConfigured();
}

/** Analysis of a prepared page from an assessment. */
export function analysisFor(page: PreparedPage, assessment: Pick<Assessment, 'text' | 'reviews'>): ScanAnalysis {
	return buildAnalysis({
		text: assessment.text,
		reviews: assessment.reviews,
		evidence: page.evidence,
		technical: technicalReportFromEvidence(page.url, page.evidence),
		page: page.text,
		coverage: page.coverage,
	});
}

/**
 * Run a full scan of `url`. Throws ScanError with a user-safe message.
 * `twoModel`: two independent reviews (Legion plans, see hasTwoModelScan).
 */
export async function runScan(url: string, opts: { twoModel?: boolean } = {}): Promise<ScanOutput> {
	const fetched = await fetchPageResult(url);
	const page = await preparePage(url, fetched.body, fetched.finalUrl);
	const assessment =
		opts.twoModel && twoModelScanEnabled()
			? await combinedAssessment(page)
			: await modelAssessment(page).then((r) => ({ text: r, reviews: [r] }));
	const analysis = analysisFor(page, assessment);
	return { analysis, scores: analysis.scores, row: scanRowFromAnalysis(analysis) };
}
