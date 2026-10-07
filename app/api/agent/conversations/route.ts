// GET /api/agent/conversations
// The signed-in user's Ari Agent conversations, newest first.

import { NextResponse } from 'next/server';
import { supabaseAriClearServer } from '@/lib/supabase/auth/server';
import { listConversations } from '@/lib/agent/conversations';
import { causeOf, conversationsRateLimit, unavailableResponse } from '@/lib/agent/chat';
import { createLogger } from '@/lib/logger';

export const runtime = 'nodejs';

const log = createLogger('agent-conversations');

export async function GET() {
	try {
		const supabase = await supabaseAriClearServer();
		const {
			data: { user },
			error,
		} = await supabase.auth.getUser();
		if (error || !user) {
			return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
		}
		const limit = await conversationsRateLimit(user.id);
		if (!limit.ok) {
			return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 });
		}
		const conversations = await listConversations({ userId: user.id, db: supabase });
		return NextResponse.json({ conversations });
	} catch (err) {
		const cause = causeOf(err);
		log.error('list failed', { cause });
		return unavailableResponse(cause, 'Conversations are not available right now.');
	}
}
