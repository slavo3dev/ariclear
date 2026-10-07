// GET /api/scans/[id]/report
// Report data for the PDF download on a saved scan: the canonical report
// (lib/report/canonical), the same model the report page and Ari Agent use.
// Paid feature: free accounts get 403 UPGRADE_REQUIRED. The PDF itself is
// drawn in the browser from this data (lib/report/pdf.ts).
//
// Scans without stored technical checks (legacy scans) get the live checks
// attached, labelled as checked now rather than at scan time. If they fail
// or take too long, the report says the checks are not available.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAriClearServer } from '@/lib/supabase/auth/server';
import { featureDenial } from '@/lib/entitlements';
import { getEntitlements } from '@/lib/entitlements.server';
import { liveTechnicalFor } from '@/lib/report/liveTechnical';
import { canonicalFromScanRow, withLiveTechnical, type ScanRowLike } from '@/lib/report/canonical';
import { createLogger, errorCode } from '@/lib/logger';

export const runtime = 'nodejs';

const log = createLogger('scan-report');

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const supabase = await supabaseAriClearServer();

	const {
		data: { user },
		error: authError,
	} = await supabase.auth.getUser();
	if (authError || !user) {
		return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
	}

	try {
		const denied = featureDenial(await getEntitlements(user.id), 'pdf');
		if (denied) return NextResponse.json(denied, { status: 403 });
	} catch {
		return NextResponse.json({ error: 'Could not load your plan. Please try again.' }, { status: 500 });
	}

	// `*`: the scoring v2 columns may not exist on an older database.
	const { data: scan, error } = await supabase
		.from('scans')
		.select('*')
		.eq('id', id)
		.eq('user_id', user.id)
		.single();

	if (error || !scan) {
		return NextResponse.json({ error: 'Scan not found' }, { status: 404 });
	}

	let report = canonicalFromScanRow(scan as ScanRowLike);
	if (!report.technical.checks) {
		try {
			const live = await liveTechnicalFor(report.url);
			if (live) report = withLiveTechnical(report, live, new Date().toISOString());
		} catch (err) {
			log.warn('live technical checks failed', { code: errorCode(err) });
		}
	}

	return NextResponse.json({ report });
}
