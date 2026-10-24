'use client';

// app/scan/[id]/ScoreBreakdown.tsx
// How each score was earned: points per rubric criterion (scoring v2), or a
// plain note that older scans have no breakdown. Data from the canonical
// report (lib/report/canonical); nothing is computed or estimated here.

import type { CanonicalReport } from '@/lib/report/canonical';
import type { CriterionScore } from '@/lib/scoring/types';
import { scoreBar } from '@/lib/score';

// Same rounding as the PDF: at most one decimal.
const pts = (n: number) => String(Math.round(n * 10) / 10);

function Criterion({ c }: { c: CriterionScore }) {
	const pct = c.available ? Math.round((c.earned / c.available) * 100) : 0;
	const lost = Math.round((c.available - c.earned) * 10) / 10;
	return (
		<li className='rounded-2xl bg-cream-50 p-3 ring-1 ring-choco-100'>
			<div className='flex items-baseline justify-between gap-3'>
				<p className='text-sm font-semibold text-choco-900'>{c.label}</p>
				<p className='shrink-0 text-xs font-semibold text-choco-700'>
					{pts(c.earned)} / {pts(c.available)}
				</p>
			</div>
			<div className='mt-1.5 h-1.5 w-full rounded-full bg-choco-100'>
				<div className={`h-1.5 rounded-full ${scoreBar(pct)}`} style={{ width: `${pct}%` }} />
			</div>
			<p className='mt-1.5 text-xs text-choco-600'>
				<span className='mr-1.5 rounded-full bg-white px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest text-choco-500 ring-1 ring-choco-100'>
					{c.method === 'deterministic' ? 'Measured' : 'AI judgement'}
				</span>
				{c.method === 'model' && c.rating !== null && <span className='mr-1'>Rated {c.rating} of 4.</span>}
				{c.note}
			</p>
			{c.method === 'model' && c.evidence.length > 0 && (
				<ul className='mt-1.5 space-y-1'>
					{c.evidence.map((q) => (
						<li key={q} className='border-l-2 border-choco-200 pl-2 text-xs italic text-choco-700'>
							“{q}”
						</li>
					))}
				</ul>
			)}
			{c.method === 'deterministic' && c.checks && c.checks.length > 0 && (
				<ul className='mt-1.5 space-y-0.5'>
					{c.checks.map((k) => (
						<li key={k.label} className='flex justify-between gap-2 text-[11px] text-choco-600'>
							<span>
								<span aria-hidden className='mr-1'>
									{k.got === null ? '–' : k.got >= k.points ? '✓' : '✗'}
								</span>
								{k.label}
							</span>
							<span className='shrink-0'>
								{k.got === null ? 'could not check (not counted)' : `${pts(k.got)} / ${pts(k.points)}`}
							</span>
						</li>
					))}
				</ul>
			)}
			{lost > 0 && (c.gap || c.fix) && (
				<div className='mt-1.5 space-y-0.5 text-[11px] text-choco-700'>
					{c.gap && (
						<p>
							<span className='font-semibold'>Points lost ({pts(lost)}):</span> {c.gap}
						</p>
					)}
					{c.fix && (
						<p>
							<span className='font-semibold'>To earn them:</span> {c.fix}
						</p>
					)}
				</div>
			)}
		</li>
	);
}

export function ScoreBreakdown({ report }: { report: CanonicalReport }) {
	return (
		<div className='rounded-3xl border border-choco-100 bg-white p-5 shadow-sm'>
			<div className='flex flex-wrap items-baseline justify-between gap-2'>
				<p className='text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>Score breakdown</p>
				<p className='text-[11px] text-choco-500'>{report.scoring.label}</p>
			</div>

			{!report.breakdown ? (
				<p className='mt-3 rounded-2xl bg-cream-50 p-3 text-sm text-choco-700 ring-1 ring-choco-100'>
					Detailed breakdown unavailable: this scan was scored with the legacy method (v1), which stored only
					the final scores. Run a new scan to see how each point is earned. Scores from the two methods are
					not directly comparable.
				</p>
			) : (
				<div className='mt-4 grid gap-5 md:grid-cols-2'>
					{(
						[
							['Human Understanding', report.scores.human, report.breakdown.human],
							['AI Understanding', report.scores.ai, report.breakdown.ai],
						] as const
					).map(([title, score, criteria]) => (
						<div key={title}>
							<p className='mb-2 text-xs font-semibold text-choco-900'>
								{title}: {score} / 100
							</p>
							<ul className='space-y-2'>
								{criteria.map((c) => (
									<Criterion key={c.id} c={c} />
								))}
							</ul>
						</div>
					))}
					<p className='text-[11px] text-choco-500 md:col-span-2'>{report.scoreMath.formula}</p>
				</div>
			)}
			{report.review?.truncated && (
				<p className='mt-3 text-[11px] text-choco-500'>
					The page is long: the first {report.review.reviewedChars.toLocaleString('en-US')} of{' '}
					{report.review.totalChars.toLocaleString('en-US')} characters were assessed. Nothing beyond that is
					reported as missing.
				</p>
			)}
		</div>
	);
}
