// app/components/agent/AskAri.tsx
// Contextual entry points into Ari Agent. Each one opens /agent and sends a
// fixed question about the given scan (lib/agent/types CONTEXT_PROMPTS).
// The conversation is complementary: everything here is also on the page.

import Link from 'next/link';

const LINKS = [
	{ ask: 'explain_scan', label: 'Explain this report' },
	{ ask: 'fix_issue', label: 'Help me fix the top issue' },
	{ ask: 'compare_scan', label: 'Compare with my previous scan' },
] as const;

export function agentHref(ask: string, scanId?: string | null): string {
	const p = new URLSearchParams({ ask });
	if (scanId) p.set('scan', scanId);
	return `/agent?${p.toString()}`;
}

/** A row of "Ask Ari" buttons for a scan report. */
export function AskAriPanel({ scanId }: { scanId: string }) {
	return (
		<div className='flex flex-col gap-3 rounded-3xl border border-choco-100 bg-cream-50 p-4 sm:flex-row sm:items-center sm:justify-between'>
			<div className='flex items-center gap-3'>
				<span className='flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-choco-800 text-xs font-bold text-white'>
					Ari
				</span>
				<div>
					<p className='text-sm font-semibold text-choco-900'>Ask Ari about this report</p>
					<p className='text-xs text-choco-600'>Plain-language answers from this scan’s findings.</p>
				</div>
			</div>
			<div className='flex flex-wrap gap-2'>
				{LINKS.map((l) => (
					<Link
						key={l.ask}
						href={agentHref(l.ask, scanId)}
						className='rounded-full border border-choco-200 bg-white px-3 py-1.5 text-xs font-medium text-choco-800 transition hover:border-choco-400'>
						{l.label}
					</Link>
				))}
			</div>
		</div>
	);
}

/** One "Ask Ari" button, e.g. on the dashboard. */
export function AskAriButton({ ask = 'next', scanId, label = 'What should I improve next?' }: { ask?: string; scanId?: string | null; label?: string }) {
	return (
		<Link
			href={agentHref(ask, scanId)}
			className='inline-flex items-center gap-2 rounded-full border border-choco-200 bg-white px-4 py-2 text-sm font-semibold text-choco-800 transition hover:border-choco-400'>
			<span className='flex h-5 w-5 items-center justify-center rounded-full bg-choco-800 text-[9px] font-bold text-white'>Ari</span>
			{label}
		</Link>
	);
}
