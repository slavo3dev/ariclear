'use client';

// app/scan/[id]/IssuesChecklist.tsx
// The scan's issues in priority order (canonical report), each with its
// category, severity, evidence and confidence (scoring v2), why it matters
// and the fix, a checkbox saved to the scan (PATCH /api/scans/[id]) and an
// "Ask Ari" button that opens the assistant about that issue.
// Older scans (legacy v1) have no category, severity or evidence: nothing is
// guessed for them.

import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import type { ReportIssue } from '@/lib/report/canonical';
import { CATEGORY_LABEL, EVIDENCE_KIND_LABEL, PILLAR_LABEL, SEVERITY_LABEL, type Severity } from '@/lib/analysis/taxonomy';
import { useAskAri } from '@ariclear/components';

const SEVERITY_CLASS: Record<Severity, string> = {
	critical: 'bg-red-100 text-red-800 ring-red-200',
	high: 'bg-orange-100 text-orange-800 ring-orange-200',
	medium: 'bg-amber-50 text-amber-800 ring-amber-200',
	low: 'bg-choco-50 text-choco-700 ring-choco-200',
};

function Chip({ children, className = 'bg-white text-choco-600 ring-choco-100' }: { children: React.ReactNode; className?: string }) {
	return (
		<span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${className}`}>
			{children}
		</span>
	);
}

export function IssuesChecklist({ scanId, issues }: { scanId: string; issues: ReportIssue[] }) {
	const [checked, setChecked] = useState<Record<string, boolean>>(() =>
		Object.fromEntries(issues.map((i) => [i.id, i.done])),
	);
	const [open, setOpen] = useState<string | null>(issues[0]?.id ?? null);
	const saving = useRef(0);
	const ari = useAskAri();

	if (issues.length === 0) return null;

	const done = issues.filter((i) => checked[i.id]).length;
	const pct = Math.round((done / issues.length) * 100);

	const toggle = async (id: string) => {
		const next = !checked[id];
		setChecked((c) => ({ ...c, [id]: next }));
		const ticket = ++saving.current;
		try {
			const res = await fetch(`/api/scans/${scanId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ checklist: [{ id, checked: next }] }),
			});
			if (!res.ok) throw new Error();
		} catch {
			// Roll back only if no newer toggle has happened since.
			if (ticket === saving.current) {
				setChecked((c) => ({ ...c, [id]: !next }));
			}
			toast.error('Could not save. Please try again.');
		}
	};

	return (
		<div className='rounded-3xl border border-choco-100 bg-white p-5 shadow-sm'>
			<div className='flex items-center justify-between gap-3'>
				<p className='text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>
					Issues to fix · most important first
				</p>
				<p className='text-xs font-medium text-choco-600'>
					{done} of {issues.length} marked done by you
				</p>
			</div>
			<div className='mt-2 h-1.5 w-full rounded-full bg-choco-100'>
				<div className='h-1.5 rounded-full bg-green-600 transition-all' style={{ width: `${pct}%` }} />
			</div>

			{done > 0 && (
				<p className='mt-1.5 text-[11px] text-choco-500'>
					Ticks are your own record. A new scan checks whether a fix worked.
				</p>
			)}

			<ul className='mt-4 space-y-2'>
				{issues.map((issue) => {
					const isDone = !!checked[issue.id];
					const isOpen = open === issue.id;
					return (
						<li key={issue.id} className='rounded-2xl bg-cream-50 ring-1 ring-choco-100'>
							<div className='flex items-start gap-3 p-3'>
								<input
									type='checkbox'
									checked={isDone}
									onChange={() => toggle(issue.id)}
									aria-label={`Mark "${issue.title}" as done`}
									className='mt-0.5 h-4 w-4 shrink-0 accent-choco-900'
								/>
								<button
									type='button'
									onClick={() => setOpen(isOpen ? null : issue.id)}
									aria-expanded={isOpen}
									className='flex-1 text-left'>
									<span
										className={`block text-sm font-semibold ${
											isDone ? 'text-choco-400 line-through' : 'text-choco-900'
										}`}>
										{issue.title}
									</span>
									{(issue.severity || issue.category) && (
										<span className='mt-1 flex flex-wrap gap-1.5'>
											{issue.severity && (
												<Chip className={SEVERITY_CLASS[issue.severity]}>{SEVERITY_LABEL[issue.severity]}</Chip>
											)}
											{issue.category && <Chip>{CATEGORY_LABEL[issue.category]}</Chip>}
											{issue.pillar && <Chip>{PILLAR_LABEL[issue.pillar]}</Chip>}
										</span>
									)}
								</button>
								<span aria-hidden className='text-xs text-choco-400'>
									{isOpen ? '▲' : '▼'}
								</span>
							</div>
							{isOpen && (
								<div className='space-y-2 border-t border-choco-100 px-3 pb-3 pl-10 pt-2'>
									{issue.evidence && (
										<div className='text-xs text-choco-700'>
											<span className='font-semibold text-choco-900'>Evidence: </span>
											{issue.evidence.quote ? (
												<span className='italic'>“{issue.evidence.quote}”</span>
											) : (
												<span>{issue.source === 'check' ? 'measured by a technical check' : 'no exact quote'}</span>
											)}
											{issue.evidence.element && <span className='text-choco-500'> · {issue.evidence.element}</span>}
											<span className='ml-1.5'>
												<Chip
													className={
														issue.evidence.kind === 'measurement'
															? 'bg-green-50 text-green-800 ring-green-200'
															: 'bg-white text-choco-600 ring-choco-200'
													}>
													{EVIDENCE_KIND_LABEL[issue.evidence.kind]}
												</Chip>
											</span>
											{issue.evidence.kind === 'page_text' && (
												<span className='mt-0.5 block text-[11px] text-choco-500'>
													The quote is on the page; what it means is an AI judgement.
												</span>
											)}
										</div>
									)}
									{issue.visualClaim && (
										<p className='text-[11px] text-amber-800'>
											This finding describes how the page looks, which a text-only review cannot verify. Check it
											yourself before acting on it.
										</p>
									)}
									{isDone && (
										<p className='text-[11px] text-choco-500'>
											Marked done by you. Not yet verified: run a new scan to check the fix.
										</p>
									)}
									{issue.explanation && (
										<p className='text-xs text-choco-700'>
											<span className='font-semibold text-choco-900'>Why it matters: </span>
											{issue.explanation}
										</p>
									)}
									{issue.fix && (
										<p className='whitespace-pre-wrap text-xs text-choco-700'>
											<span className='font-semibold text-green-800'>Fix: </span>
											{issue.fix}
										</p>
									)}
									{(issue.impact || issue.effort) && (
										<p className='text-[11px] text-choco-500'>
											{issue.impact && `Impact: ${issue.impact}`}
											{issue.impact && issue.effort && ' · '}
											{issue.effort && `Effort: ${issue.effort}`}
										</p>
									)}
									{ari.available && (
										<button
											type='button'
											onClick={() => ari.open({ scanId, issueId: issue.id, issueTitle: issue.title })}
											className='inline-flex items-center gap-1.5 rounded-full border border-choco-200 bg-white px-3 py-1 text-[11px] font-semibold text-choco-800 transition hover:border-choco-400'>
											<span className='flex h-4 w-4 items-center justify-center rounded-full bg-choco-800 text-[7px] font-bold text-white'>
												Ari
											</span>
											Ask Ari about this issue
										</button>
									)}
								</div>
							)}
						</li>
					);
				})}
			</ul>
		</div>
	);
}
