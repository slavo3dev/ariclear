'use client';

// app/history/ScoreTrend.tsx
// Small per-site trend: Human Understanding, AI Understanding and technical
// score across saved scans, oldest to newest. Plain SVG, no chart library.
// Scores from different scoring methods are not comparable: the line breaks
// where the method changed, and the change (+/-) is only computed over the
// scans that use the latest method.

import { scoringVersionOf } from '@/lib/report/canonical';
import { scoresComparable, scoringLabel } from '@/lib/scoring/types';

export type TrendPoint = {
	created_at: string;
	human_score: number;
	ai_score: number;
	technical_score: number | null;
	/** Absent before migration 20261205000000; read through scoringVersionOf. */
	scoring_version?: number | null;
	analysis?: unknown;
	issues?: unknown;
};

const SERIES = [
	{ key: 'human_score', label: 'Human Understanding', color: '#b86a3f', dash: '' },
	{ key: 'ai_score', label: 'AI Understanding', color: '#2b1510', dash: '' },
	{ key: 'technical_score', label: 'Technical', color: '#5a8a5a', dash: '4 3' },
] as const;

const W = 280;
const H = 72;
const PAD = 6;

function fmt(iso: string) {
	return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function ScoreTrend({ points }: { points: TrendPoint[] }) {
	// Oldest first, at most the last 12 scans.
	const data = [...points]
		.sort((a, b) => a.created_at.localeCompare(b.created_at))
		.slice(-12);
	if (data.length < 2) return null;

	const x = (i: number) => PAD + (i * (W - 2 * PAD)) / (data.length - 1);
	const y = (v: number) => PAD + ((100 - v) * (H - 2 * PAD)) / 100;

	const versions = data.map((d) => scoringVersionOf(d));
	// Runs of consecutive scans with the same method: one line per run.
	const runs: number[][] = [];
	versions.forEach((v, i) => {
		const run = runs[runs.length - 1];
		if (run && scoresComparable(versions[run[0]], v)) run.push(i);
		else runs.push([i]);
	});
	const breaks = runs.slice(1).map((r) => r[0]);
	const latestRun = runs[runs.length - 1];
	const first = data[latestRun[0]];
	const last = data[data.length - 1];
	const methodChanged = runs.length > 1;
	const olderVersion = methodChanged ? versions[runs[runs.length - 2][0]] : null;

	// Change over the latest method's scans only (needs at least two).
	const summary = SERIES.map((s) => {
		const a = first[s.key];
		const b = last[s.key];
		if (a == null || b == null || latestRun.length < 2) return null;
		return { ...s, from: a, to: b, delta: b - a };
	}).filter(Boolean) as Array<(typeof SERIES)[number] & { from: number; to: number; delta: number }>;

	const description = summary
		.map((s) => `${s.label} ${s.from} to ${s.to}`)
		.join(', ');

	return (
		<figure className='mt-3'>
			<svg
				viewBox={`0 0 ${W} ${H}`}
				className='h-[72px] w-full max-w-[320px]'
				role='img'
				aria-label={`Score trend from ${fmt(data[0].created_at)} to ${fmt(last.created_at)}${
					description ? `: ${description}` : ''
				}${methodChanged ? '. The scoring method changed; earlier scores are not comparable.' : ''}`}>
				{[25, 50, 75].map((g) => (
					<line
						key={g}
						x1={PAD}
						x2={W - PAD}
						y1={y(g)}
						y2={y(g)}
						stroke='#f0e4d8'
						strokeWidth={1}
					/>
				))}
				{breaks.map((i) => (
					<line
						key={`break-${i}`}
						data-testid='scoring-method-break'
						x1={(x(i - 1) + x(i)) / 2}
						x2={(x(i - 1) + x(i)) / 2}
						y1={PAD / 2}
						y2={H - PAD / 2}
						stroke='#a08070'
						strokeWidth={1}
						strokeDasharray='2 2'
					/>
				))}
				{SERIES.flatMap((s) =>
					runs.map((run, r) => {
						const pts = run
							.map((i) => (data[i][s.key] == null ? null : `${x(i)},${y(data[i][s.key] as number)}`))
							.filter(Boolean);
						if (pts.length === 0) return null;
						if (pts.length === 1) {
							const [cx, cy] = (pts[0] as string).split(',').map(Number);
							return <circle key={`${s.key}-${r}`} cx={cx} cy={cy} r={2} fill={s.color} />;
						}
						return (
							<polyline
								key={`${s.key}-${r}`}
								points={pts.join(' ')}
								fill='none'
								stroke={s.color}
								strokeWidth={2}
								strokeDasharray={s.dash || undefined}
								strokeLinecap='round'
								strokeLinejoin='round'
							/>
						);
					}),
				)}
			</svg>
			<figcaption className='mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-choco-600'>
				{summary.map((s) => (
					<span key={s.key} className='inline-flex items-center gap-1'>
						<span
							aria-hidden
							className='inline-block h-0.5 w-3'
							style={{ background: s.color }}
						/>
						{s.label} {s.from}→{s.to}
						<span
							className={
								s.delta > 0 ? 'text-green-700' : s.delta < 0 ? 'text-red-700' : 'text-choco-400'
							}>
							({s.delta > 0 ? '+' : ''}
							{s.delta})
						</span>
					</span>
				))}
				<span className='text-choco-400'>
					{fmt(first.created_at)} – {fmt(last.created_at)}
				</span>
			</figcaption>
			{methodChanged && olderVersion !== null && (
				<p className='mt-1 text-[11px] text-choco-500'>
					<span className='font-semibold'>Scoring method changed.</span> Scores before {fmt(first.created_at)} used
					the {scoringLabel(olderVersion).replace(/^Legacy scoring/, 'legacy method')} and are not directly
					comparable.
				</p>
			)}
		</figure>
	);
}
