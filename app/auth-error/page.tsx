// /auth-error: where /api/auth/confirm sends a reset or sign-in link that
// cannot be used (missing or expired code). Before Phase 01 it redirected to
// /error, which did not exist, so users saw a bare 404.

import type { Metadata } from 'next';
import Link from 'next/link';
import { Navbar, SiteFooter } from '@ariclear/components';

export const metadata: Metadata = {
	title: 'Link expired — AriClear',
	robots: { index: false, follow: false },
};

export default function AuthErrorPage() {
	return (
		<div className='flex min-h-screen flex-col bg-cream-50'>
			<Navbar />
			<main className='mx-auto w-full max-w-xl flex-1 px-4 py-16'>
				<div className='rounded-3xl border border-choco-100 bg-white p-8 text-center shadow-sm'>
					<h1 className='text-2xl font-semibold text-choco-900'>This link has expired</h1>
					<p className='mt-2 text-sm text-choco-700'>
						Email links work once and only for a short time. Request a new one from the log-in
						window (&quot;Forgot password?&quot;) and use it right away.
					</p>
					<div className='mt-6 flex flex-col justify-center gap-2 sm:flex-row'>
						<Link
							href='/?signin=1'
							className='rounded-full bg-choco-900 px-5 py-2.5 text-sm font-semibold text-cream-50 hover:bg-choco-800'>
							Go to log in
						</Link>
						<a
							href='mailto:hello@ariclear.com?subject=Sign-in%20link%20problem'
							className='rounded-full border border-choco-200 bg-cream-50 px-5 py-2.5 text-sm font-medium text-choco-800 hover:bg-choco-50'>
							Contact support
						</a>
					</div>
				</div>
			</main>
			<SiteFooter />
		</div>
	);
}
