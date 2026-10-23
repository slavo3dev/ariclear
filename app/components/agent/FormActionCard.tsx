'use client';

// app/components/agent/FormActionCard.tsx
// Ari's proposals to fill a form, and links to reports. The workflow:
//   1. the card shows the proposed values (current -> proposed);
//   2. the proposal is validated again here (lib/agent/actions), whatever
//      the server or the model said;
//   3. Apply needs a click; if it would replace something the user typed,
//      a second, explicit confirmation is shown;
//   4. values go into the page's own React state through the registered
//      form adapter; Undo puts the previous values back;
//   5. the user submits the form themselves. For a rewrite test the card
//      offers "Score this rewrite", which only ever runs on a click.
// If the form is not on this page, the card links to the page instead.

import Link from 'next/link';
import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { applyFormProposal, FORM_REGISTRY, undoFormProposal, validateProposal } from '@/lib/agent/actions';
import type { FormActionCard, ReportLinkCard } from '@/lib/agent/types';
import { useAriState } from './AriContext';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Step =
	| { step: 'preview' }
	| { step: 'confirm_overwrite'; fields: string[] }
	| { step: 'applied'; previous: Record<string, string> }
	| { step: 'undone' };

export function FormActionCardView({ card }: { card: FormActionCard }) {
	const ari = useAriState();
	const checked = useMemo(
		() => validateProposal({ type: card.action, target: card.target, fields: card.fields }),
		[card.action, card.target, card.fields],
	);
	const [state, setState] = useState<Step>({ step: 'preview' });
	const spec = checked.ok ? FORM_REGISTRY[checked.proposal.target] : null;
	const adapter = checked.ok ? ari?.forms.get(checked.proposal.target) : undefined;
	const current = adapter ? safeValues(adapter.getValues) : {};

	const shell = (children: React.ReactNode) => (
		<div className='min-w-0 rounded-2xl border border-choco-100 bg-white p-4 shadow-sm' data-testid='form-action-card'>
			<p className='text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>
				Suggested {spec ? spec.label.toLowerCase() : 'form'} values
			</p>
			{children}
		</div>
	);

	if (!checked.ok || !spec) {
		return shell(
			<p className='mt-2 text-xs text-red-700'>This proposal could not be checked, so it cannot be applied.</p>,
		);
	}
	const fields = checked.proposal.fields;

	const apply = (force: boolean) => {
		if (!adapter) return;
		const result = applyFormProposal({ getValues: () => safeValues(adapter.getValues), setValues: adapter.setValues }, fields, force);
		if (result.status === 'needs_confirm') {
			setState({ step: 'confirm_overwrite', fields: result.fields });
			return;
		}
		const before = result.previous;
		setState({ step: 'applied', previous: before });
		toast((t) => (
			<span className='flex items-center gap-3'>
				Ari filled the {spec.label.toLowerCase()}.
				<button
					type='button'
					className='font-semibold underline'
					onClick={() => {
						undoFormProposal(adapter, before);
						setState({ step: 'undone' });
						toast.dismiss(t.id);
					}}>
					Undo
				</button>
			</span>
		));
	};

	const undo = () => {
		if (!adapter || state.step !== 'applied') return;
		undoFormProposal(adapter, state.previous);
		setState({ step: 'undone' });
	};

	const openHref =
		checked.proposal.target === 'website_rewrite'
			? card.scanId && UUID.test(card.scanId)
				? `/scan/${card.scanId}`
				: null
			: spec.page.path;

	return shell(
		<>
			{card.reason && <p className='mt-2 text-sm text-choco-700'>{card.reason}</p>}
			<dl className='mt-3 space-y-2'>
				{Object.entries(fields).map(([key, value]) => {
					const label = spec.fields[key]?.label ?? key;
					const now = current[key]?.trim();
					return (
						<div key={key} className='rounded-xl bg-cream-50 px-3 py-2 ring-1 ring-choco-100'>
							<dt className='text-[10px] font-semibold uppercase tracking-widest text-choco-500'>{label}</dt>
							{adapter && now && now !== value && (
								<dd className='mt-0.5 text-xs text-choco-400 line-through'>{now}</dd>
							)}
							<dd className='mt-0.5 whitespace-pre-wrap text-sm text-choco-900 [overflow-wrap:anywhere]'>{value}</dd>
						</div>
					);
				})}
			</dl>

			<div className='mt-3 flex flex-wrap items-center gap-2'>
				{!adapter ? (
					openHref ? (
						<>
							<Link
								href={openHref}
								className='rounded-full bg-choco-800 px-4 py-2 text-xs font-semibold text-white hover:bg-choco-900'>
								Open {spec.page.label}
							</Link>
							<span className='text-[11px] text-choco-500'>Then apply the values from this card.</span>
						</>
					) : (
						<span className='text-[11px] text-choco-500'>Open the page with this form to apply the values.</span>
					)
				) : state.step === 'preview' || state.step === 'undone' ? (
					<>
						<button
							type='button'
							onClick={() => apply(false)}
							className='rounded-full bg-choco-800 px-4 py-2 text-xs font-semibold text-white transition hover:bg-choco-900'>
							{state.step === 'undone' ? 'Apply again' : 'Apply to the form'}
						</button>
						<span className='text-[11px] text-choco-500'>Nothing changes until you press Apply. You can undo.</span>
					</>
				) : state.step === 'confirm_overwrite' ? (
					<div className='w-full rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200' role='alert'>
						<p>
							This replaces what is already in:{' '}
							<b>{state.fields.map((k) => spec.fields[k]?.label ?? k).join(', ')}</b>. Replace it?
						</p>
						<div className='mt-2 flex gap-2'>
							<button
								type='button'
								onClick={() => apply(true)}
								className='rounded-full bg-choco-800 px-3 py-1.5 font-semibold text-white hover:bg-choco-900'>
								Replace
							</button>
							<button
								type='button'
								onClick={() => setState({ step: 'preview' })}
								className='rounded-full border border-choco-300 px-3 py-1.5 font-semibold text-choco-800'>
								Keep mine
							</button>
						</div>
					</div>
				) : (
					<>
						<span className='rounded-full bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-800 ring-1 ring-green-200'>
							Applied to the form
						</span>
						<button
							type='button'
							onClick={undo}
							className='rounded-full border border-choco-300 px-3 py-1.5 text-xs font-semibold text-choco-800 hover:bg-cream-50'>
							Undo
						</button>
						{checked.proposal.type === 'propose_rewrite_test' && adapter.submit && (
							<button
								type='button'
								onClick={() => adapter.submit?.()}
								className='rounded-full bg-choco-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-choco-900'>
								Score this rewrite
							</button>
						)}
						<span className='text-[11px] text-choco-500'>Review the form, then submit it yourself.</span>
					</>
				)}
			</div>
		</>,
	);
}

export function ReportLinkCardView({ card }: { card: ReportLinkCard }) {
	if (!UUID.test(card.scanId)) return null;
	return (
		<div className='flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-choco-100 bg-white p-4 shadow-sm'>
			<div className='min-w-0'>
				<p className='text-[11px] font-semibold uppercase tracking-[0.12em] text-choco-500'>Report</p>
				<p className='text-sm font-semibold text-choco-900 [overflow-wrap:anywhere]'>{card.domain}</p>
				{card.reason && <p className='text-xs text-choco-600'>{card.reason}</p>}
			</div>
			<Link
				href={`/scan/${card.scanId}`}
				className='rounded-full bg-choco-800 px-4 py-2 text-xs font-semibold text-white hover:bg-choco-900'>
				Open report →
			</Link>
		</div>
	);
}

function safeValues(get: () => Record<string, string>): Record<string, string> {
	try {
		const v = get();
		return v && typeof v === 'object' ? v : {};
	} catch {
		return {};
	}
}
