# Phase 02: Ari Agent foundation — completion report

| | |
|---|---|
| Scope | Owner's "Phase 02: Official Product Requirements Addendum" (2026-12-03). It replaces the earlier Phase 02 (production hardening), which moved to Phase 03 unchanged |
| Branch | `main` (owner's instruction: no new branch). Base: `b48a2b1` (Phase 01 merged) |
| State | **All changes uncommitted, for the owner's review.** Nothing pushed, merged or deployed. Migration **not applied** |
| Checks | lint 0 errors / 0 warnings · typecheck 0 errors · **137/137 tests** (90 before, 47 new) · production build OK |

**Owner decisions taken at the start:**
- Phase 02 covers the agent only; hardening is deferred.
- Ari uses Claude Opus 5.5.
- All signed-in accounts can use Ari, with daily caps: 15 messages a day on free accounts and 100 on paid plans.

---

## 1. What was built

### 1.1 The `/agent` experience
- **The page:** dedicated route `/agent`, signed-in only (`proxy.ts`), noindex, disallowed in robots.txt.
- **Chat:** streaming replies (NDJSON over `fetch`) and a Stop button.
- **Persistent conversations:**
  - a list sorted by last activity;
  - open, rename and delete (delete asks for confirmation);
  - "New conversation";
  - the open conversation stays in the URL (`?c=`), so a reload reopens it.
- **Starters:** five suggested conversation starters.
- **Tool states:** a spinner, then a tick, or an error with a short reason.
- **Structured cards:**
  - scan summary (4 scores, band labels from `lib/score`);
  - scan history;
  - action plan;
  - scan proposal.
- **Rich text, safely:** paragraphs, lists and bold. No HTML is rendered, and links work only to AriClear pages (`/scan/<id>`, `/history`, `/dashboard`, `/pricing`, `/scan`, `/agent`).
- **Context:** the account's plan, websites and latest scans go with every message, plus the report the user came from.

### 1.2 Entry points
| Where | Entry point |
|---|---|
| Signed-in nav | "Ask Ari" tab |
| Dashboard header | "What should I improve next?" |
| Scan report (above the issues) | "Explain this report", "Help me fix the top issue", "Compare with my previous scan" (each opens Ari focused on that scan and sends the question once) |

The dashboard, reports and the direct URL scan on `/scan` are unchanged apart from these buttons.

### 1.3 Tools (all read-only, all authorized in code)
| Tool | Addendum requirement |
|---|---|
| `get_business_overview` | business information (plan, sites, latest scans, what is not available yet) |
| `get_latest_scan` | latest website scan |
| `get_human_understanding` | Human Understanding findings |
| `get_ai_understanding` | AI Understanding findings |
| `get_scan_history` | scan history |
| `get_recommendations` | existing recommendations (saved action plan) |
| `propose_scan` | "a new scan only through the existing authorized scan service with explicit user intent": returns a card; the scan runs only when the user presses "Run this scan", through `POST /api/analyze` |

**No tool** exists for AI visibility, competitors or monitoring. The system prompt tells Ari to say these are not available and never to estimate them.

### 1.4 Agent layer (`lib/agent/`)
| Module | Responsibility |
|---|---|
| `services/scans.ts`, `services/workspace.ts` | Application services. Read-only, `UserScope` (the user's RLS client plus a `user_id` filter). Reusable by a future MCP server |
| `tools.ts`, `schema.ts` | Tool names, descriptions, closed JSON schemas, and a validator that uses the same schema |
| `executor.ts` | The tool must exist; input validated; 40 calls/min per user; 15 s timeout; safe error messages; results capped at 12,000 characters |
| `model/types.ts`, `model/anthropic.ts`, `model/index.ts` | The provider-independent `AgentModel` interface and the Claude adapter |
| `orchestrator.ts` | The loop: model → parallel tools → fenced results → model. At most `AI_AGENT_MAX_STEPS` calls; the last one has `tool_choice: none` |
| `prompt.ts` | Fixed system prompt (three pillars, rules, `UNTRUSTED_RULE`) and the per-turn context block |
| `chat.ts` | Request handling: validation, caps by plan, ownership, context, streaming, saving |
| `conversations.ts` | List, open, create, append, rename, delete |
| `display.ts`, `types.ts` | Shared types, stream parsing, the link allow-list (also used in the browser) |

### 1.5 Database
`supabase/migrations/20261204000000_ari_agent.sql` (**NOT APPLIED**, additive only):
- **Tables:** `agent_conversations` and `agent_messages`, the latter with a `seq` column for insertion order.
- **Access:** RLS SELECT own; every other client privilege revoked; writes only by the server.
- **Cascades:** deleting a conversation deletes its messages; deleting the user deletes both.

Until the migration is applied, `/agent` loads but answers "Ari is not available right now" (503 with a clean message, covered by a test).

## 2. Architecture decisions

| # | Decision | Why |
|---|---|---|
| A1 | **Messages API with our own loop**, not Managed Agents | The addendum asks for provider-independent services, our own conversation store and permission checks in our code. Managed Agents would host the loop at Anthropic. It remains an option for long-running or scheduled agent work |
| A2 | **Model:** Claude Opus 5.5 (`ANTHROPIC_AGENT_MODEL`), adaptive thinking, effort `medium` | Owner decision. `medium` is the model's default and suits chat; it can be tuned later per measured quality |
| A3 | **Server-side refusal fallback on** (`fallbacks: 'default'`, beta header) | A declined request is retried on a fallback model inside the same call instead of failing |
| A4 | **Fixed system prompt; per-turn context inside the user message** | Prompt caching stays effective, and a saved conversation replays exactly. Claude requires its thinking and tool blocks back unchanged, so the history is **append-only** and never trimmed |
| A5 | **Store provider-native content and provider-independent display parts** | Replays are exact for the same provider. Another provider would get the text (`historyFrom`), and the UI never depends on a provider format |
| A6 | **Conversation cap of 200 saved rows** instead of trimming history | Trimming would break replay and caching. Compaction (beta) is the next step if real conversations reach the cap |
| A7 | **Scans are proposed, never run by the agent** | Explicit user intent; all plan limits stay in the one scan route |
| A8 | **NDJSON stream over `fetch`** | No new dependency; works with POST bodies and the Stop button |
| A9 | **No new dependencies** | The schema validator, Markdown-lite renderer and stream parser are about 200 lines in total |

The future MCP server is designed but not built: [AGENT-ARCHITECTURE.md §7](../architecture/AGENT-ARCHITECTURE.md).

## 3. Files

**Added**
```
supabase/migrations/20261204000000_ari_agent.sql          (NOT APPLIED)
lib/agent/types.ts, schema.ts, tools.ts, executor.ts, orchestrator.ts, prompt.ts,
          chat.ts, conversations.ts, display.ts
lib/agent/services/scans.ts, services/workspace.ts
lib/agent/model/types.ts, model/anthropic.ts, model/index.ts
app/agent/page.tsx, layout.tsx, AgentClient.tsx
app/agent/components/ChatView.tsx, Cards.tsx, RichText.tsx
app/api/agent/chat/route.ts
app/api/agent/conversations/route.ts, conversations/[id]/route.ts
app/components/agent/AskAri.tsx, index.ts
tests/helpers/fakeDb.ts
tests/unit/agent-tools.test.ts, agent-orchestrator.test.ts, agent-anthropic.test.ts, agent-display.test.ts
tests/api/agent.test.ts
docs/product/PRODUCT-PILLARS.md, docs/product/ARI-AGENT.md
docs/architecture/AGENT-ARCHITECTURE.md
docs/phases/PHASE-02.md, docs/phases/screenshots/phase-02/*.png
```

**Modified**
```
lib/ai/limits.ts                    AI_AGENT_* limits
proxy.ts                            /agent and /api/agent/* require a session
app/robots.ts                       disallow /agent
app/components/index.ts             export the Ask Ari components
app/components/layout/Navbar.tsx    "Ask Ari" tab
app/dashboard/page.tsx              "What should I improve next?" button
app/scan/[id]/ScanResultsClient.tsx Ask Ari panel on the report
.env.example                        ANTHROPIC_AGENT_MODEL, AGENT_PROVIDER, AI_AGENT_*
README.md, AGENTS.md, docs/README.md
docs/product/PRODUCT-VISION.md, docs/architecture/CURRENT-ARCHITECTURE.md,
docs/architecture/TARGET-ARCHITECTURE.md, docs/roadmap/ROADMAP.md, docs/security/SECURITY.md
```

**Removed:** none.

## 4. Tests

```
pnpm lint       0 errors, 0 warnings
pnpm typecheck  0 errors
pnpm test       14 files, 137 tests passed (47 new)
pnpm build      OK; /agent, /api/agent/chat, /api/agent/conversations, /api/agent/conversations/[id]
```

| Area | What is tested |
|---|---|
| Input validation | closed schemas reject unknown fields, wrong types, out-of-range values and bad UUIDs; every tool schema is closed |
| Authorization | another user's scan id returns "not found" from every scan tool; history lists only the user's scans; another user's conversation is 404 for chat, open, rename and delete, and is unchanged afterwards; a focus scan that is not the user's is ignored and its domain never reaches the prompt |
| Entitlements and cost | free and paid daily caps (`AI_AGENT_MESSAGES_PER_DAY_*`), the upgrade hint only for free accounts, free cap 0 → 403, the tool-call rate limit, the conversation cap (409), the step limit with `tool_choice: none` on the last step |
| Actions | `propose_scan` makes no network call and reports `scanStarted: false`; plan denial shown on the card; non-web URLs refused |
| Loop | text-only answer; tool round with results fenced as `<untrusted_tool_result>`; tool failures returned as errors; refused turns and `max_tokens`-cut tool calls are neither run nor saved; model errors become fixed messages |
| Claude adapter | request shape (model, output cap, adaptive thinking, effort, closed tools with eager streaming, fallback beta and `fallbacks: 'default'`, `cache_control`, no `temperature`); SSE parsing (text deltas, tool input, thinking signature kept, usage); a 429 maps to a safe message without provider text; history conversion |
| Persistence and UI helpers | messages saved in order with the context block; display merging across tool rounds; NDJSON parsing; event folding; the link allow-list |

**Manual checks (dev server, signed out):**
- `/agent` → 307 to sign-in;
- `POST /api/agent/chat`, `GET /api/agent/conversations` and `DELETE /api/agent/conversations/<id>` → 401;
- `robots.txt` disallows `/agent`.

**Not covered:**
- a signed-in run against a real database;
- a live Claude call (see §6).

## 5. Screenshots

Rendered from the real UI components with sample data, because `/agent` needs a signed-in account and the unapplied migration. The temporary preview page was deleted afterwards.

| File | Shows |
|---|---|
| [agent-conversation.png](screenshots/phase-02/agent-conversation.png) | a conversation: tool steps, scan summary card, explanation, action plan, scan proposal |
| [agent-streaming.png](screenshots/phase-02/agent-streaming.png) | a reply streaming in: finished tool, history card, a tool still running |
| [agent-empty.png](screenshots/phase-02/agent-empty.png) | new conversation with starters |
| [agent-mobile.png](screenshots/phase-02/agent-mobile.png) | narrow screen (conversation list behind a button) |
| [agent-entry.png](screenshots/phase-02/agent-entry.png) | entry points on the report and the dashboard |

## 6. Limitations

- **No live model call yet.** The Claude request was verified against the SDK types and a stubbed API, but not against the real API. One short live check (about $0.05) is recommended before launch.
- **Grounding is instructed, not measured.** Ari is told to use only tool facts, but there is no eval of answer accuracy yet (Phase 03).
- **Long conversations stop at 200 saved rows**, about 30–60 questions; the user then starts a new one. There is no compaction.
- **The business is the account plus its websites.** There is no business profile (name, category, locations) yet; that is PROPOSED with AI Visibility.
- **"Help me fix" is report-level** (the top issue), not per issue.
- **Live technical checks are not run by the agent.** It reads the technical score stored at scan time.
- **Daily caps use the same rate-limit stores** as the rest of the app, with the same memory fallback (SECURITY O2).

## 7. Blockers (owner action)

1. **Apply the migration** `supabase/migrations/20261204000000_ari_agent.sql` in the Supabase SQL Editor, then run the two verification queries in its header. Until then `/agent` answers "not available".
2. **Retention and privacy:** choose how long conversations are kept (SECURITY O12), and add Ari conversations to the privacy page.
3. **Live check:** allow one short real call to Claude (or try `/agent` yourself after the migration) to confirm the request is accepted end to end (SECURITY O13).
4. **Carried over from Phase 01:** revoke the unused credentials (SECURITY §4).

## 8. Recommendations for Phase 03 (production hardening; not started)

1. Everything in ROADMAP Phase 03: security headers and consent, error tracking, scoring accuracy, the copy pass, the email provider. Make rate limits fail closed for AI endpoints, Ari included.
2. **Ari quality:**
   - a small eval of real questions against fixture scans, checking that answers use only tool facts, link correctly and never claim visibility data;
   - then tune effort and the prompt.
3. **Ari cost:** after a week of use, review the token columns and the `turn` log. Adjust caps or the model (`ANTHROPIC_AGENT_MODEL`) if needed.
4. **UX:** per-issue "Help me fix this" links; a "Copy" button on rewritten copy; show remaining daily messages.

**Phase 02 stops here. Phase 03 has not been started.**
