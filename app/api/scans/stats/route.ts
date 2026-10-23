import { supabaseAriClearServer } from '@/lib/supabase/auth/server';
import { NextResponse } from 'next/server';
import { createLogger, errorCode } from '@/lib/logger';
import { scanStats } from '@/lib/scans/stats';

const log = createLogger('scans/stats');

// GET /api/scans/stats - Get statistics for the authenticated user
export async function GET() {
	try {
		const supabase = await supabaseAriClearServer();

		// Check authentication
		const {
			data: { user },
			error: authError,
		} = await supabase.auth.getUser();

		if (authError || !user) {
			return NextResponse.json(
				{ error: 'Unauthorized' },
				{ status: 401 },
			);
		}

		// Get all scans for the user
		const { data: scans, error } = await supabase
			.from('scans')
			.select('*')
			.eq('user_id', user.id);

		if (error) {
			log.error('list failed', { code: error.code ?? 'unknown' });
			return NextResponse.json(
				{ error: 'Failed to fetch scans' },
				{ status: 500 },
			);
		}

		return NextResponse.json({ stats: scanStats(scans) });
	} catch (error) {
		log.error('failed', { code: errorCode(error) });
		return NextResponse.json(
			{ error: 'Internal server error' },
			{ status: 500 },
		);
	}
}
