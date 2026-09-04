// app/agent/page.tsx
// Ari Agent: conversational access to the same scans, plans and limits as
// the dashboard. Sign-in is required (proxy.ts redirects signed-out
// visitors). Query parameters:
//   ?c=<conversation id>               open a conversation
//   ?ask=<key>&scan=<scan id>          contextual entry point from a report
//                                      (keys in lib/agent/types CONTEXT_PROMPTS)

import { Navbar, SiteFooter } from '@ariclear/components';
import { CONTEXT_PROMPTS } from '@/lib/agent/types';
import { isUuid } from '@/lib/agent/services/scans';
import { AgentClient } from './AgentClient';

type Search = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : null);

export default async function AgentPage({ searchParams }: { searchParams: Search }) {
	const sp = await searchParams;
	const c = one(sp.c);
	const ask = one(sp.ask);
	const scan = one(sp.scan);

	return (
		<div className='flex min-h-screen flex-col'>
			<Navbar />
			<main className='flex-1 bg-cream-50'>
				<div className='mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8'>
					<AgentClient
						initialConversationId={c && isUuid(c) ? c : null}
						initialAsk={ask && ask in CONTEXT_PROMPTS ? ask : null}
						initialScanId={scan && isUuid(scan) ? scan : null}
					/>
				</div>
			</main>
			<SiteFooter />
		</div>
	);
}
