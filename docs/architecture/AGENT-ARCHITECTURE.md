# Ari Agent architecture

Status labels:
- **IMPLEMENTED (beta):** in the code since Phase 02. Needs migration `20261204000000_ari_agent.sql`, which is **not applied** yet.
- **PROPOSED:** designed here, not built.

Product view: [ARI-AGENT.md](../product/ARI-AGENT.md). Code: `lib/agent/`, `app/agent/`, `app/api/agent/`.

## 1. Principles

- **Ari Agent is a layer, not a product.** It calls the same services, permissions, plan limits and data as the dashboard. It has no analysis engine of its own.
- **The model never holds authority.** Authorization, ownership, input validation, rate limits and plan limits are enforced in code for every tool call, whatever the model asks for.
- **Facts come from tools.** The model explains stored findings. It never measures, and it has no tool for anything not built (AI visibility, competitors, monitoring).
- **Untrusted data stays data.** Tool results include text that came from websites. They are fenced (`<untrusted_tool_result>`) and the system prompt carries `UNTRUSTED_RULE`.
- **Actions need the user.** Nothing that writes, costs money or reaches outside runs on the model's say-so. The only action-like tool, `propose_scan`, returns a button.
- **Provider-independent.** The orchestrator, tools, services and UI do not import a model SDK. One adapter per provider.

## 2. Layers (IMPLEMENTED)

```
 Browser (/agent, "Ask Ari" entry points)
   │  POST /api/agent/chat  → NDJSON stream of AgentStreamEvent
   ▼
 Route handler (app/api/agent/chat/route.ts) ── session check only
   ▼
 Chat service (lib/agent/chat.ts)
   validate body · per-minute + per-day caps by plan · conversation ownership
   · context block (workspace + focus scan) · history · stream · save turn
   ▼
 Orchestrator (lib/agent/orchestrator.ts)
   model call → tool calls (parallel) → results (fenced) → model call …
   max AI_AGENT_MAX_STEPS calls; last call has tool_choice none
   ▼                                   ▼
 Model adapter (lib/agent/model/)     Executor (lib/agent/executor.ts)
   interface AgentModel                 tool exists? · validate input (schema.ts)
   anthropic.ts (Claude)                · 40 calls/min/user · 15 s timeout
                                        · safe error messages · 12k char cap
                                       ▼
                                      Tools (lib/agent/tools.ts)
                                       ▼
                                      Services (lib/agent/services/)
                                        scans.ts · workspace.ts
                                        UserScope = { userId, db: user's RLS client }
   ▼
 Conversations (lib/agent/conversations.ts) → agent_conversations / agent_messages
```

| Concern (addendum §5) | Where |
|---|---|
| Conversation management | `lib/agent/conversations.ts`, `app/api/agent/conversations/**` |
| Agent orchestration | `lib/agent/orchestrator.ts` |
| Tool definitions and input schemas | `lib/agent/tools.ts`, `lib/agent/schema.ts` |
| Tool execution | `lib/agent/executor.ts` |
| Business context resolution | `lib/agent/services/workspace.ts`, `contextBlock()` in `lib/agent/prompt.ts` |
| Authorization and entitlements | route (session), `chat.ts` (caps by plan, ownership), executor + services (`UserScope`), `propose_scan` (`scanDenial`), `/api/analyze` (the real scan gate) |
| Structured response rendering | cards in `lib/agent/types.ts`; `app/agent/components/Cards.tsx`, `RichText.tsx` |
| Usage tracking and cost controls | `lib/ai/limits.ts` (`AI_AGENT_*`), token counts per message in `agent_messages`, a `turn` log line (model, steps, tokens; no ids) |

## 3. Tools (IMPLEMENTED)

All are read-only and return only the signed-in user's data.

| Tool | Reads | Card |
|---|---|---|
| `get_business_overview` | plan, tracked sites, latest scan per site, what is not available yet | — |
| `get_latest_scan` | newest scan (optionally of one domain): scores, date, link | scan summary |
| `get_human_understanding` | first impression, value proposition, audience, confusions, top issues (with "marked done"), suggested copy | — |
| `get_ai_understanding` | AI summary, indexer read, missing keywords, structured-data suggestions, AI and technical scores | — |
| `get_scan_history` | scans newest first, by domain | history |
| `get_recommendations` | the saved action plan | action plan |
| `propose_scan` | plan check (`scanDenial`); **does not scan** | proposal with a "Run this scan" button |

The scan button calls `POST /api/analyze` from the browser, so sign-in, plan limits, daily caps, the two-model cap and `record_scan` all apply as usual.

**Not exposed:** AI visibility, competitor comparison, monitoring set-up, any write. The system prompt tells the model to say they are not available.

## 4. Model adapter (IMPLEMENTED: Claude)

`AgentModel` (`lib/agent/model/types.ts`) has these members:
- `runTurn`: one streamed call;
- `userMessage`;
- `toolResultsMessage`;
- `historyFrom`: stored rows become this provider's history; turns written by another provider are replayed as plain text.

The Claude adapter (`anthropic.ts`) is set up as follows:
- **Request:**
  - Messages API, streamed, manual tool loop;
  - model `ANTHROPIC_AGENT_MODEL` (default `claude-opus-5-5`);
  - adaptive thinking with effort `medium`;
  - output cap `AI_AGENT_MAX_OUTPUT_TOKENS` (8000), timeout `AI_AGENT_TIMEOUT_MS` (90 s), no SDK retries mid-stream.
- **Refusals:** server-side refusal fallback is on (beta `server-side-fallback-2026-07-01`, `fallbacks: 'default'`). If the whole chain refuses, the turn is not saved and the user sees a short message.
- **Caching:** prompt caching uses top-level `cache_control`. The system prompt is fixed, and the account context is sent inside each user message, so the prefix stays stable.
- **Replay:** the history is append-only. Assistant content (thinking blocks with signatures, text, tool and fallback blocks) is saved and replayed unchanged, as the model requires. History is never trimmed; a conversation is capped at 200 saved rows, and the user then starts a new one.
- **Tool input:** `eager_input_streaming` is on for every tool, and the executor validates every input.
- **Stops:** a `max_tokens` stop with tool calls is discarded and its tools never run. Other stops map to the provider-neutral `ModelStop` values.

**Why the Messages API and not Managed Agents:** the addendum asks for provider-independent services, our own conversation store and permission checks in our code. Managed Agents would host the loop at Anthropic. It remains an option for long-running or scheduled agent work later.

## 5. Data (IMPLEMENTED, migration NOT APPLIED)

`supabase/migrations/20261204000000_ari_agent.sql`, additive.

| Table | Columns (main) | Access |
|---|---|---|
| `agent_conversations` | `id`, `user_id`, `title`, `created_at`, `updated_at` | RLS SELECT own; no client writes |
| `agent_messages` | `id`, `seq` (order), `conversation_id`, `user_id`, `role`, `content` (provider-native jsonb), `display` (UI parts), `provider`, `model`, `input_tokens`, `output_tokens` | RLS SELECT own; no client writes |

- **Writes:** only the server writes, with the service role and filtered by the session's user id.
- **Cascades:** deleting a conversation deletes its messages; deleting a user deletes both.
- **Tool-result rows:** saved with `role = 'user'` and `display = null`, and hidden in the UI.

## 6. Streaming protocol (IMPLEMENTED)

`POST /api/agent/chat` with body `{ message, conversationId?, scanId? }`. Errors before the stream starts are JSON with `{ error }`, using these statuses:

| Status | Meaning |
|---|---|
| 400 | bad request |
| 401 | not signed in |
| 403 | free cap set to 0 |
| 404 | conversation not the user's |
| 409 | conversation full |
| 429 | rate or daily limit |
| 503 | not configured, or tables missing |

Otherwise the response is `application/x-ndjson`, one event per line:
- `conversation`
- `text`
- `tool_start`
- `tool_end`
- `card`
- `error`
- `done`

The browser folds the events into the same display parts that are saved (`lib/agent/display.ts`), so a reloaded conversation looks the same as it did live.

## 7. Future MCP server (PROPOSED, not built)

The services in `lib/agent/services/` and the tool definitions are the boundary an MCP server would expose. Nothing in Phase 02 implements it.

**Shape:**
- An authenticated MCP endpoint, for example `/api/mcp` (streamable HTTP), in the same Next.js app.
- It lists the same tools: name, description and `inputSchema` from `lib/agent/tools.ts`.
- `tools/call` goes through the **same executor**: validation, rate limits and `UserScope`.

**Authentication:**
- OAuth 2.1 with the user's AriClear account (Supabase Auth as the identity provider), per the MCP authorization spec.
- Tokens are scoped and short-lived, and are never Supabase service keys.
- Each token maps to one user, and the server builds a `UserScope` from it.

**Permission boundaries:**

| Scope | Tools | Notes |
|---|---|---|
| `reports:read` | the six read tools | default |
| `scans:propose` | `propose_scan` | still returns a proposal; the scan needs the user in AriClear |
| `scans:run` | **PROPOSED**: a tool that runs a scan | needs explicit per-call user confirmation (MCP elicitation) and the same `/api/analyze` limits; counts against the plan |
| `monitoring:write` | **PROPOSED** | recurring commitments need explicit approval and a recurring plan |

**Other rules:**
- **Audit:** a log line per call (tool, outcome, duration; no ids or content), plus per-token rate limits.
- **Not exposed over MCP:** billing, account settings, deleting scans or conversations, and anything that changes customer subscription terms.

## 8. Open items

- **Live verification:** no live Claude call was made in Phase 02. Tests use a stubbed API (request shape, stream parsing, error mapping).
- **Long conversations:** compaction is not used, and the cap is 200 rows per conversation. Server-side compaction (beta) is a candidate if real conversations hit the cap.
- **Cost:** with Opus 5.5 a turn costs about $0.03–0.08 with caching. Review real usage (the `turn` log line and the token columns) after launch.
