// POST /api/analyze
// Runs a full scan for a signed-in user and SAVES it. The report stored in
// `scans` is the one built on the server (lib/analysis/runScan); the browser
// never sends scores. Claiming the scan (plan limits) and saving it happen in
// one database transaction (record_scan()).

import { NextResponse } from 'next/server';
import { runScan, ScanError } from '@/lib/analysis/runScan';
import { supabaseAriClearServer } from '@/lib/supabase/auth/server';
import { rateLimit, rateLimitAll } from '@/lib/security/rateLimit';
import { aiLimits, DAY_MS } from '@/lib/ai/limits';
import { claimScanLimits, hasTwoModelScan, scanDenial } from '@/lib/entitlements';
import {
	getEntitlements,
	recordScan,
	EntitlementsUnavailableError,
} from '@/lib/entitlements.server';
import { createLogger, errorCode } from '@/lib/logger';
import { normalizeDomain } from '@/lib/domain';

export const runtime = 'nodejs';
// A Legion two-model scan (GPT and Claude review, then Claude merges) takes
// about 1-2 minutes; see lib/analysis/claudeScan for the per-step limits.
export const maxDuration = 300;

const log = createLogger('analyze');

function isValidHttpUrl(input: string) {
	try {
		const u = new URL(input);
		return u.protocol === 'http:' || u.protocol === 'https:';
	} catch {
		return false;
	}
}

export async function POST(req: Request) {
	try {
		// Auth: every scan costs an LLM call, so it requires a signed-in user.
		const supabase = await supabaseAriClearServer();
		const {
			data: { user },
			error: authError,
		} = await supabase.auth.getUser();
		if (authError || !user) {
			return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
		}

		const limits = aiLimits();
		const limit = await rateLimitAll([
			[`analyze:${user.id}`, 10, 60_000],
			// Daily cost cap for every plan (AI_SCANS_PER_DAY, default 50).
			[`analyze-day:${user.id}`, limits.scansPerDay, DAY_MS],
		], { failClosed: true });
		if (limit.storeUnavailable) {
			// Fail closed: the shared limit store is down, so costly AI work is refused.
			log.warn('rate limit store unavailable', { cause: 'rate_limit_store_unavailable' });
			return NextResponse.json(
				{ error: 'This is busy right now. Please try again in a moment.' },
				{ status: 503, headers: { 'Retry-After': String(limit.retryAfterSec) } },
			);
		}
		if (!limit.ok) {
			return NextResponse.json(
				{
					error:
						limit.retryAfterSec > 60
							? 'You have reached the daily scan limit. Please try again tomorrow.'
							: 'Too many scans. Please wait a moment.',
					rateLimited: true,
				},
				{ status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
			);
		}

		const { url } = ((await req.json().catch(() => ({}))) ?? {}) as {
			url?: string;
		};
		if (!url || !isValidHttpUrl(url)) {
			return NextResponse.json(
				{ error: 'Please provide a valid http(s) URL.' },
				{ status: 400 },
			);
		}

		// www.example.com and example.com are the same site.
		const domain = normalizeDomain(url);

		// Refuse before spending a model call. record_scan() below is the
		// real, atomic gate.
		const ent = await getEntitlements(user.id);
		const denied = scanDenial(ent, domain);
		if (denied) return NextResponse.json(denied, { status: 403 });

		// Two-model (Claude Opus) scans are capped per day; over the cap the
		// scan still runs, with GPT alone, instead of being refused.
		let twoModel = hasTwoModelScan(ent);
		if (twoModel) {
			const cap = await rateLimit(`two-model-day:${user.id}`, limits.twoModelScansPerDay, DAY_MS, {
				failClosed: true,
			});
			if (!cap.ok) {
				twoModel = false;
				log.info('two-model daily cap reached, using GPT alone');
			}
		}
		const scan = await runScan(url, { twoModel });

		// Count the scan, reserve the site slot and save the report atomically.
		// Parallel requests that all passed the pre-check stop here; only the
		// allowed number of them are saved and returned.
		const saved = await recordScan(user.id, domain, url, claimScanLimits(ent), scan.row);
		if (saved.status !== 'ok') {
			const fresh = await getEntitlements(user.id);
			const denial = scanDenial(fresh, domain);
			return NextResponse.json(
				denial ?? { error: 'Could not reserve this scan. Please try again.' },
				{ status: denial ? 403 : 409 },
			);
		}

		// The report lives at /scan/[id]; the response carries the id and the
		// scores (computed by the rubric) for the client's analytics.
		return NextResponse.json({
			scanId: saved.scanId,
			scoringVersion: scan.analysis.scoringVersion,
			scores: scan.scores,
		});
	} catch (err) {
		if (err instanceof ScanError) {
			return NextResponse.json(
				{ error: err.message, ...(err.kind === 'rate_limited' ? { rateLimited: true } : {}) },
				{ status: err.status },
			);
		}
		if (err instanceof EntitlementsUnavailableError) {
			log.error('plan or save unavailable');
			return NextResponse.json(
				{ error: 'Could not load your plan. Please try again.' },
				{ status: 500 },
			);
		}
		log.error('failed', { code: errorCode(err) });
		return NextResponse.json(
			{ error: 'Server error while analyzing the URL.' },
			{ status: 500 },
		);
	}
}
