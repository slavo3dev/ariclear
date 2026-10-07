// Server component: static marketing copy. The early-access waitlist that
// used to live here was removed in Phase 01 (the product is live).

import Link from 'next/link';
import { HeroPreviewCard } from '@ariclear/components';

export function HeroSection() {
	return (
		<section className='bg-gradient-to-b from-cream-50 to-cream-100'>
			<div className='mx-auto flex max-w-6xl flex-col gap-12 px-4 py-12 sm:px-6 sm:py-16 lg:flex-row lg:items-center lg:py-20 lg:px-8'>
				{/* Left copy */}
				<div className='flex-1 space-y-6'>
					<p className='inline-flex items-center gap-2 rounded-full border border-choco-100 bg-cream-50 px-3 py-1 text-xs font-medium text-choco-700 shadow-sm'>
						<span className='h-2 w-2 rounded-full bg-green-500' />
						Free scan with a free account · no credit card
					</p>

					{/* h2: the page's single H1 is the demo heading at the top. */}
					<h2 className='font-display text-4xl tracking-tight text-choco-900 sm:text-5xl lg:text-6xl'>
						Your website has 8 seconds.{' '}
						<span className='text-choco-500'>
							Most fail in the first two.
						</span>
					</h2>

					{/* Science stat pills */}
					<div className='flex flex-wrap gap-3'>
						{[
							{ stat: '8s', label: 'avg. human attention span' },
							{
								stat: '2 scores',
								label: 'Human + AI Understanding, one scan',
							},
							{
								stat: '55%',
								label: 'of visitors leave in under 15s',
							},
							{
								stat: 'Evidence',
								label: 'every finding quotes your page',
							},
						].map(({ stat, label }) => (
							<div
								key={stat}
								className='flex flex-col gap-0.5 rounded-xl border border-choco-100 bg-white/70 px-3 py-2'>
								<span className='text-base font-semibold text-choco-900'>
									{stat}
								</span>
								<span className='text-[11px] text-choco-500'>
									{label}
								</span>
							</div>
						))}
					</div>

					<p className='max-w-xl text-base leading-relaxed text-choco-700 sm:text-lg'>
						AriClear critiques your homepage like a brutally honest
						first-time visitor — then like an AI indexer. You get a
						Human Understanding and AI Understanding score, specific
						line-by-line fixes, and rewritten copy for both visitors and AI
						systems.
					</p>

					{/* Calls to action: the live product, not a waitlist. */}
					<div className='flex flex-col gap-3 pt-2 sm:flex-row sm:items-center'>
						<Link
							href='/scan'
							className='inline-flex items-center justify-center rounded-full bg-choco-900 px-6 py-2.5 text-sm font-semibold text-cream-50 transition hover:bg-choco-800'>
							Run my free full scan
						</Link>
						<Link
							href='/pricing'
							className='inline-flex items-center justify-center rounded-full border border-choco-200 bg-white/80 px-6 py-2.5 text-sm font-medium text-choco-800 transition hover:bg-cream-50'>
							See plans
						</Link>
						<p className='text-[11px] text-choco-500 sm:ml-2'>
							Free account · 1 full scan · no credit card
						</p>
					</div>
				</div>

				{/* Right: preview card */}
				<HeroPreviewCard />
			</div>
		</section>
	);
}
