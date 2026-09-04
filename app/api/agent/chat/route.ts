// POST /api/agent/chat
// One message to Ari Agent. Body: { message, conversationId?, scanId? }.
// Streams JSON lines (lib/agent/types AgentStreamEvent). Sign-in required;
// limits, ownership and tool authorization are enforced in lib/agent.

import { NextResponse } from 'next/server';
import { supabaseAriClearServer } from '@/lib/supabase/auth/server';
import { handleChat } from '@/lib/agent/chat';
import { createLogger, errorCode } from '@/lib/logger';

export const runtime = 'nodejs';
// Up to AI_AGENT_MAX_STEPS model calls (default 6) for one message.
export const maxDuration = 300;

const log = createLogger('agent-chat-route');

export async function POST(req: Request) {
	try {
		const supabase = await supabaseAriClearServer();
		const {
			data: { user },
			error,
		} = await supabase.auth.getUser();
		if (error || !user) {
			return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
		}
		return await handleChat(req, user.id, supabase);
	} catch (err) {
		log.error('chat failed', { code: errorCode(err) });
		return NextResponse.json({ error: 'Ari could not answer right now. Please try again.' }, { status: 500 });
	}
}
