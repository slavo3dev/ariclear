// POST /api/auth/update-password  { password }
// Sets a new password for the signed-in session. Reached from the password
// reset email (/confirm creates the recovery session, then /reset-password).
//
// Hardened in Phase 01:
// * requires a session (401 otherwise);
// * validates the body (same length rules as sign-up);
// * rate limited per user and per IP;
// * never returns Supabase's raw error text.

import { NextResponse } from 'next/server';
import { supabaseAriClearServer } from '@/lib/supabase/auth/server';
import { clientIp, rateLimitAll } from '@/lib/security/rateLimit';
import { createLogger, errorCode } from '@/lib/logger';

const log = createLogger('auth-update-password');

const MIN_PASSWORD = 6;
const MAX_PASSWORD = 200;

export async function POST(req: Request) {
	try {
		const supabase = await supabaseAriClearServer();
		const {
			data: { user },
		} = await supabase.auth.getUser();
		if (!user) {
			return NextResponse.json(
				{ message: 'Your reset link has expired. Request a new one.' },
				{ status: 401 },
			);
		}

		const limit = await rateLimitAll([
			[`pw-update:${user.id}`, 5, 60 * 60_000],
			[`pw-update-ip:${clientIp(req)}`, 10, 60 * 60_000],
		]);
		if (!limit.ok) {
			return NextResponse.json(
				{ message: 'Too many attempts. Please try again later.' },
				{ status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
			);
		}

		const body = await req.json().catch(() => null);
		const password = typeof body?.password === 'string' ? body.password : '';
		if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
			return NextResponse.json(
				{ message: `Your password must be at least ${MIN_PASSWORD} characters.` },
				{ status: 400 },
			);
		}

		const { error } = await supabase.auth.updateUser({ password });
		if (error) {
			// Supabase rejects weak or reused passwords with a 422.
			const weak = error.status === 422 || /password/i.test(error.code ?? '');
			log.warn('update failed', { code: error.code ?? errorCode(error) });
			return NextResponse.json(
				{
					message: weak
						? 'Choose a different, stronger password.'
						: 'Could not update your password. Request a new reset link.',
				},
				{ status: 400 },
			);
		}

		return NextResponse.json({ success: true });
	} catch (err) {
		log.error('failed', { code: errorCode(err) });
		return NextResponse.json({ message: 'Server error. Please try again.' }, { status: 500 });
	}
}
