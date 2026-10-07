// lib/report/liveTechnical.ts
// SERVER ONLY. Live technical checks for a report that has none stored
// (legacy scans), with a hard time limit so the PDF download never hangs.
// The checks fetch the user's URL through safeFetch (SSRF guard).

import { runTechnicalChecks } from '@/lib/analysis/technicalChecks';
import type { StoredCheck } from '@/lib/report/canonical';

export const LIVE_TECHNICAL_TIMEOUT_MS = 8000;

/** The checks for `url`, or null if they did not finish in time. Throws on failure. */
export async function liveTechnicalFor(
	url: string,
	timeoutMs = LIVE_TECHNICAL_TIMEOUT_MS,
): Promise<{ score: number; checks: StoredCheck[] } | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), timeoutMs);
	});
	try {
		const result = await Promise.race([runTechnicalChecks(url), timeout]);
		if (!result) return null;
		return {
			score: result.score,
			checks: result.checks.map((c) => ({
				id: c.id,
				group: c.group,
				label: c.label,
				status: c.status,
				impact: c.impact,
				detail: c.detail,
				...(c.fix ? { fix: c.fix } : {}),
			})),
		};
	} finally {
		if (timer) clearTimeout(timer);
	}
}
