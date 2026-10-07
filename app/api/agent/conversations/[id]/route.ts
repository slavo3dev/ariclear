// /api/agent/conversations/[id]
//   GET    the conversation and its messages (as shown in the UI)
//   PATCH  rename: { title }
//   DELETE delete it and its messages (the page asks the user to confirm)
// Only the owner's conversations are found; anything else is 404.

import { NextResponse } from 'next/server';
import { supabaseAriClearServer } from '@/lib/supabase/auth/server';
import {
	deleteConversation,
	getConversation,
	loadDisplayMessages,
	renameConversation,
} from '@/lib/agent/conversations';
import { causeOf, conversationsRateLimit, unavailableResponse } from '@/lib/agent/chat';
import { createLogger } from '@/lib/logger';

export const runtime = 'nodejs';

const log = createLogger('agent-conversation');

type Ctx = { params: Promise<{ id: string }> };

async function signedIn() {
	const supabase = await supabaseAriClearServer();
	const {
		data: { user },
		error,
	} = await supabase.auth.getUser();
	if (error || !user) return null;
	const limit = await conversationsRateLimit(user.id);
	return { user, supabase, limited: !limit.ok };
}

const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
const limited = () => NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 });
const notFound = () => NextResponse.json({ error: 'Conversation not found.' }, { status: 404 });
const unavailable = (cause: string) => unavailableResponse(cause, 'Conversations are not available right now.');

export async function GET(_req: Request, { params }: Ctx) {
	try {
		const s = await signedIn();
		if (!s) return unauthorized();
		if (s.limited) return limited();
		const { id } = await params;
		const scope = { userId: s.user.id, db: s.supabase };
		const conversation = await getConversation(scope, id);
		if (!conversation) return notFound();
		const messages = await loadDisplayMessages(scope, conversation.id);
		return NextResponse.json({ conversation, messages });
	} catch (err) {
		const cause = causeOf(err);
		log.error('get failed', { cause });
		return unavailable(cause);
	}
}

export async function PATCH(req: Request, { params }: Ctx) {
	try {
		const s = await signedIn();
		if (!s) return unauthorized();
		if (s.limited) return limited();
		const { id } = await params;
		const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
		if (typeof body?.title !== 'string' || !body.title.trim()) {
			return NextResponse.json({ error: 'Enter a title.' }, { status: 400 });
		}
		const conversation = await renameConversation(s.user.id, id, body.title);
		if (!conversation) return notFound();
		return NextResponse.json({ conversation });
	} catch (err) {
		const cause = causeOf(err);
		log.error('rename failed', { cause });
		return unavailable(cause);
	}
}

export async function DELETE(_req: Request, { params }: Ctx) {
	try {
		const s = await signedIn();
		if (!s) return unauthorized();
		if (s.limited) return limited();
		const { id } = await params;
		if (!(await deleteConversation(s.user.id, id))) return notFound();
		return NextResponse.json({ deleted: true });
	} catch (err) {
		const cause = causeOf(err);
		log.error('delete failed', { cause });
		return unavailable(cause);
	}
}
