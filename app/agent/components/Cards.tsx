'use client';

// app/agent/components/Cards.tsx
// Structured results inside Ari's replies. Data comes from tool results
// (saved scans), never from the model's text. Score colours come from
// lib/score.

import Link from 'next/link';
import { useState } from 'react';
import { scoreBadge, scoreText } from '@/lib/score';
import { FormActionCardView, ReportLinkCardView } from '@/app/components/agent/FormActionCard';
import type {
	AgentCard,
	RecommendationsCard,
	ScanHistoryCard,
	ScanProposalCard,
	ScanSummaryCard,
} from '@/lib/agent/types';

const date = (iso: string) =>
	new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function Shell({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
	return (
		<div className='rounded-2xl border border-choco-100 bg-white p-4 shadow-sm'>
			<div className='mb-3 flex items-center justify-between gap-3'>
				<p className='text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>{title}</p>
				{action}
			</div>
			{children}
		</div>
	);
}

function Score({ label, value }: { label: string; value: number | null }) {
	if (value === null) {
		return (
			<div className='rounded-xl bg-cream-50 px-3 py-2 ring-1 ring-choco-100'>
				<p className='text-[10px] font-semibold uppercase tracking-widest text-choco-500'>{label}</p>
				<p className='text-lg font-bold text-choco-300'>—</p>
			</div>
		);
	}
	const badge = scoreBadge(value);
	return (
		<div className='rounded-xl bg-cream-50 px-3 py-2 ring-1 ring-choco-100'>
			<p className='text-[10px] font-semibold uppercase tracking-widest text-choco-500'>{label}</p>
			<p className={`text-lg font-bold ${scoreText(value)}`}>{value}</p>
			<span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.classes}`}>{badge.label}</span>
		</div>
	);
}

function SummaryCard({ card }: { card: ScanSummaryCard }) {
	return (
		<Shell
			title={`Scan · ${card.domain} · ${date(card.createdAt)}`}
			action={
				<Link href={`/scan/${card.scanId}`} className='text-xs font-semibold text-choco-600 hover:text-choco-900'>
					Open report →
				</Link>
			}>
			<div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
				<Score label='Overall' value={card.overall} />
				<Score label='Human Understanding' value={card.human} />
				<Score label='AI Understanding' value={card.ai} />
				<Score label='Technical' value={card.technical} />
			</div>
		</Shell>
	);
}

function HistoryCard({ card }: { card: ScanHistoryCard }) {
	return (
		<Shell
			title={card.domain ? `History · ${card.domain}` : 'Scan history'}
			action={
				<Link href='/history' className='text-xs font-semibold text-choco-600 hover:text-choco-900'>
					All scans →
				</Link>
			}>
			<ul className='divide-y divide-choco-100'>
				{card.scans.map((s) => (
					<li key={s.scanId} className='flex items-center justify-between gap-3 py-2 text-sm'>
						<div className='min-w-0'>
							<p className='truncate font-medium text-choco-900'>{s.domain}</p>
							<p className='text-xs text-choco-500'>{date(s.createdAt)}</p>
						</div>
						<div className='flex shrink-0 items-center gap-3 text-xs text-choco-600'>
							<span>
								Human <b className={scoreText(s.human)}>{s.human}</b>
							</span>
							<span>
								AI <b className={scoreText(s.ai)}>{s.ai}</b>
							</span>
							<Link href={`/scan/${s.scanId}`} className={`text-base font-bold ${scoreText(s.overall)} hover:underline`}>
								{s.overall}
							</Link>
						</div>
					</li>
				))}
			</ul>
		</Shell>
	);
}

const LEVEL: Record<string, string> = {
	high: 'bg-red-50 text-red-700 ring-red-200',
	medium: 'bg-amber-50 text-amber-700 ring-amber-200',
	low: 'bg-green-50 text-green-700 ring-green-200',
};

function RecommendationsList({ card }: { card: RecommendationsCard }) {
	return (
		<Shell
			title={`Action plan · ${card.domain}`}
			action={
				<Link href={`/scan/${card.scanId}`} className='text-xs font-semibold text-choco-600 hover:text-choco-900'>
					Open report →
				</Link>
			}>
			<ol className='space-y-3'>
				{card.steps.map((s, i) => (
					<li key={i} className='flex gap-3'>
						<span className='mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-choco-800 text-xs font-semibold text-white'>
							{i + 1}
						</span>
						<div className='min-w-0'>
							<p className='text-sm font-semibold text-choco-900'>{s.title}</p>
							<div className='mt-1 flex flex-wrap gap-1.5'>
								<span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${LEVEL[s.impact]}`}>{s.impact} impact</span>
								<span className='rounded-full bg-cream-50 px-2 py-0.5 text-[10px] font-medium text-choco-700 ring-1 ring-choco-100'>
									{s.effort} effort
								</span>
							</div>
							{s.details && <p className='mt-1 text-xs leading-relaxed text-choco-700'>{s.details}</p>}
						</div>
					</li>
				))}
			</ol>
		</Shell>
	);
}

type ProposalState =
	| { step: 'idle' }
	| { step: 'running' }
	| { step: 'done'; scanId: string }
	| { step: 'error'; message: string; upgrade: boolean };

function ProposalCard({ card }: { card: ScanProposalCard }) {
	const [state, setState] = useState<ProposalState>({ step: 'idle' });

	// The user's click is the consent. The scan runs through the normal,
	// authorized scan endpoint with all plan limits and daily caps.
	const run = async () => {
		setState({ step: 'running' });
		try {
			const res = await fetch('/api/analyze', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ url: card.url }),
			});
			const data = (await res.json().catch(() => ({}))) as {
				scanId?: string;
				error?: string;
				message?: string;
				requiresUpgrade?: boolean;
			};
			if (res.ok && data.scanId) {
				setState({ step: 'done', scanId: data.scanId });
			} else {
				setState({
					step: 'error',
					message: data.message || data.error || 'The scan could not run. Please try again.',
					upgrade: Boolean(data.requiresUpgrade),
				});
			}
		} catch {
			setState({ step: 'error', message: 'The scan could not run. Please try again.', upgrade: false });
		}
	};

	return (
		<Shell title='Proposed scan'>
			<p className='text-sm font-semibold text-choco-900'>{card.domain}</p>
			<p className='mt-0.5 break-all text-xs text-choco-500'>{card.url}</p>
			<p className='mt-2 text-sm text-choco-700'>{card.reason}</p>
			{!card.allowed && card.note && state.step === 'idle' && (
				<p className='mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200'>{card.note}</p>
			)}
			<div className='mt-3 flex flex-wrap items-center gap-3'>
				{state.step === 'idle' &&
					(card.allowed ? (
						<button
							type='button'
							onClick={run}
							className='rounded-full bg-choco-800 px-4 py-2 text-xs font-semibold text-white transition hover:bg-choco-900'>
							Run this scan
						</button>
					) : (
						<Link href='/pricing' className='rounded-full bg-choco-800 px-4 py-2 text-xs font-semibold text-white hover:bg-choco-900'>
							See plans
						</Link>
					))}
				{state.step === 'idle' && <span className='text-[11px] text-choco-500'>Nothing runs until you press the button.</span>}
				{state.step === 'running' && (
					<span className='flex items-center gap-2 text-xs text-choco-700'>
						<Spinner /> Scanning… this usually takes 20–40 seconds.
					</span>
				)}
				{state.step === 'done' && (
					<Link href={`/scan/${state.scanId}`} className='rounded-full bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700'>
						Scan finished · open the report →
					</Link>
				)}
				{state.step === 'error' && (
					<span className='text-xs text-red-700'>
						{state.message}{' '}
						{state.upgrade && (
							<Link href='/pricing' className='font-semibold underline'>
								See plans
							</Link>
						)}
					</span>
				)}
			</div>
		</Shell>
	);
}

export function Spinner() {
	return (
		<span
			aria-hidden
			className='inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-choco-200 border-t-choco-600'
		/>
	);
}

export function CardView({ card }: { card: AgentCard }) {
	switch (card.kind) {
		case 'scan_summary':
			return <SummaryCard card={card} />;
		case 'scan_history':
			return <HistoryCard card={card} />;
		case 'recommendations':
			return <RecommendationsList card={card} />;
		case 'scan_proposal':
			return <ProposalCard card={card} />;
		case 'form_action':
			return <FormActionCardView card={card} />;
		case 'report_link':
			return <ReportLinkCardView card={card} />;
		default:
			return null;
	}
}
