-- 20261204000000_ari_agent.sql
-- Phase 02 (Ari Agent). STATUS: NOT APPLIED. Additive only: creates two new
-- tables for agent conversations. No existing table, column or row changes.
--
-- Why: Ari Agent keeps a persistent conversation history per user.
--   * agent_conversations: one row per conversation (title, timestamps).
--   * agent_messages: every turn. `content` holds the model provider's own
--     message blocks, replayed unchanged on the next turn (Claude requires
--     its thinking and tool blocks back as they were). `display` holds the
--     provider-independent parts the UI renders (text, tool steps, cards).
--
-- Access model (same as scans):
--   * RLS on; a user can SELECT only their own rows.
--   * No client role can INSERT, UPDATE or DELETE. The server writes with the
--     service role after checking the session and ownership
--     (app/api/agent/**, lib/agent/conversations.ts).
--   * Deleting a user (auth.users) deletes their conversations; deleting a
--     conversation deletes its messages (ON DELETE CASCADE).
--
-- How to run: Supabase SQL Editor (AriClear project). Safe while the app is
-- live. Re-runnable (IF NOT EXISTS / DROP POLICY IF EXISTS).
--
-- Verify afterwards:
--   select table_name, grantee, privilege_type
--   from information_schema.role_table_grants
--   where table_schema = 'public'
--     and table_name in ('agent_conversations', 'agent_messages')
--     and grantee in ('anon', 'authenticated')
--   order by 1, 2, 3;
--   -- expect: only SELECT for authenticated, nothing for anon
--   select tablename, policyname, cmd from pg_policies
--   where tablename in ('agent_conversations', 'agent_messages');
--   -- expect: one SELECT policy on each
--
-- Rollback (deletes all agent conversations, so only before real use):
--   drop table if exists public.agent_messages;
--   drop table if exists public.agent_conversations;

begin;

create table if not exists public.agent_conversations (
	id uuid primary key default gen_random_uuid(),
	user_id uuid not null references auth.users (id) on delete cascade,
	title text not null default 'New conversation'
		check (char_length(title) between 1 and 120),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

create index if not exists agent_conversations_user_updated_idx
	on public.agent_conversations (user_id, updated_at desc);

create table if not exists public.agent_messages (
	id uuid primary key default gen_random_uuid(),
	-- Insertion order. Messages of one turn are saved in one insert and share
	-- a timestamp, so order by seq, never by created_at.
	seq bigint generated always as identity,
	conversation_id uuid not null references public.agent_conversations (id) on delete cascade,
	user_id uuid not null references auth.users (id) on delete cascade,
	-- 'user' rows include tool results sent back to the model.
	role text not null check (role in ('user', 'assistant')),
	-- Provider-native message content, replayed to the same provider.
	content jsonb not null,
	-- Provider-independent parts for the UI; null for tool-result rows.
	display jsonb,
	provider text not null default 'anthropic',
	model text,
	input_tokens integer check (input_tokens is null or input_tokens >= 0),
	output_tokens integer check (output_tokens is null or output_tokens >= 0),
	created_at timestamptz not null default now()
);

create index if not exists agent_messages_conversation_seq_idx
	on public.agent_messages (conversation_id, seq);
create index if not exists agent_messages_user_created_idx
	on public.agent_messages (user_id, created_at desc);

alter table public.agent_conversations enable row level security;
alter table public.agent_messages enable row level security;

drop policy if exists "Users read own agent conversations" on public.agent_conversations;
create policy "Users read own agent conversations"
	on public.agent_conversations for select
	to authenticated
	using (auth.uid() = user_id);

drop policy if exists "Users read own agent messages" on public.agent_messages;
create policy "Users read own agent messages"
	on public.agent_messages for select
	to authenticated
	using (auth.uid() = user_id);

-- Least privilege: Supabase grants ALL on new tables to anon/authenticated by
-- default. Keep SELECT for signed-in users (RLS limits it to their rows).
revoke all on public.agent_conversations, public.agent_messages from anon, authenticated;
grant select on public.agent_conversations, public.agent_messages to authenticated;

commit;
