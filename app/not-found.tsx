// Site-wide 404 page (none existed before Phase 01).

import type { Metadata } from 'next';
import Link from 'next/link';
import { Navbar, SiteFooter } from '@ariclear/components';

export const metadata: Metadata = {
	title: 'Page not found — AriClear',
	robots: { index: false, follow: false },
};

export default function NotFound() {
	return (
		<div className='flex min-h-screen flex-col bg-cream-50'>
			<Navbar />
			<main className='mx-auto w-full max-w-xl flex-1 px-4 py-16'>
				<div className='rounded-3xl border border-choco-100 bg-white p-8 text-center shadow-sm'>
					<h1 className='text-2xl font-semibold text-choco-900'>Page not found</h1>
					<p className='mt-2 text-sm text-choco-700'>
						That page does not exist or has moved.
					</p>
					<Link
						href='/'
						className='mt-6 inline-block rounded-full bg-choco-900 px-5 py-2.5 text-sm font-semibold text-cream-50 hover:bg-choco-800'>
						Back to AriClear
					</Link>
				</div>
			</main>
			<SiteFooter />
		</div>
	);
}
