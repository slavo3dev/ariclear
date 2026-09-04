import { NextResponse } from 'next/server';
import { supabaseAriClearServer } from '@/lib/supabase/auth/server';

export async function GET(req: Request) {
	const url = new URL(req.url);

	const code = url.searchParams.get('code');
	const rawNext = url.searchParams.get('next') ?? '/';
	// Only allow same-site relative paths (blocks //evil.com and absolute URLs)
	const next =
		rawNext.startsWith('/') &&
		!rawNext.startsWith('//') &&
		!rawNext.startsWith('/\\')
			? rawNext
			: '/';

	if (!code) {
		return NextResponse.redirect(
			new URL('/auth-error?reason=missing_code', req.url),
		);
	}

	const supabase = await supabaseAriClearServer();

	const { error } = await supabase.auth.exchangeCodeForSession(code);

	if (error) {
		return NextResponse.redirect(
			new URL('/auth-error?reason=invalid_code', req.url),
		);
	}

	return NextResponse.redirect(new URL(next, req.url));
}
