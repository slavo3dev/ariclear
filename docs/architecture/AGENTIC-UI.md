# Agentic UI: the global Ari Assistant, page context and form actions

Status: **implemented in Phase 02.2 (beta)**, not yet deployed.
Owner review is pending.
Related docs: `docs/product/ARI-AGENT.md` (product) and `docs/architecture/AGENT-ARCHITECTURE.md` (agent backend).

Ari is one assistant with two interfaces:

| Interface | Where | Code |
|---|---|---|
| Full page | `/agent` | `app/agent/AgentClient.tsx` |
| Assistant panel | "Ask Ari" button on signed-in app pages | `app/components/agent/AriPanel.tsx` |

Both interfaces share the following:
- **Backend:** the same routes, `POST /api/agent/chat` and `/api/agent/conversations[/id]`.
- **Conversations:** the same conversations, tools and cards.
- **Client:** the same client hook, `useAgentChat`.

There is no second backend, no MCP and no new dependency.

## 1. Pieces

| Layer | File | Role |
|---|---|---|
| Provider | `app/components/agent/AriContext.tsx` | Holds the page context, the registered forms, the selected issue and the panel state. Mounted once in `app/layout.tsx`. |
| Panel | `app/components/agent/AriPanel.tsx` | The launcher and the panel (resizable on desktop, a drawer on mobile). |
| Chat hook | `app/components/agent/useAgentChat.ts` | Conversation list, open, new, rename, delete, send (NDJSON stream), Stop and cross-window sync. |
| Form card | `app/components/agent/FormActionCard.tsx` | Preview, Apply, overwrite confirmation, Undo, "Open page". |
| Action registry | `lib/agent/actions.ts` (pure) | The forms Ari may fill, their fields and limits, and the validators. |
| Page context | `lib/agent/pageContext.ts` (pure) | Context shape, parser and suggested questions. |
| Verification | `lib/agent/services/context.ts` (server) | Checks every identifier against the user's data. |
| Panel state | `lib/agent/panelState.ts` (pure) | Reducer, width clamp and the routes where the panel is offered. |
| Sync | `lib/agent/sync.ts` (pure) | BroadcastChannel message parsing and effects. |
| Cost | `lib/agent/cost.ts` (pure) | Estimated cost per turn, for the `turn` log line. |

## 2. Where the panel appears

`assistantRoute(pathname)` decides where the panel is offered:
- **Shown** on `/dashboard`, `/scan`, `/scan/[id]`, `/history`, `/brand-awareness` and `/pricing`, to signed-in users only.
- **Hidden** on `/agent`, which is the full interface.

The panel stays open across client navigation because it lives in the root layout.

Layout behaviour:
- **Desktop (≥ 768 px):** the panel is fixed to the right edge at full height.
  - Drag the left edge to resize it.
  - Width is clamped to 320–720 px and to at most 90% of the window.
  - The width is saved in `localStorage['ari-panel-width']`.
  - The body gets `padding-right` equal to the panel width, so the panel never covers page controls.
- **Mobile:** an 88vh bottom drawer with a backdrop.

Panel controls:
- **Header:**
  - a conversation picker;
  - "+ New";
  - "Expand", which opens `/agent?c=<id>` with the same conversation;
  - close.
- **Context chip:** shows the page, the domain and the selected issue. "×" removes the context until the page changes; "Use this page" puts it back.
- **Below the chip:** suggested questions, streaming text, tool indicators ("Reading the selected issue ✓"), cards, Stop, errors and a loading state.

## 3. Hook API (for pages)

All hooks are exported from `@ariclear/components`.

```ts
// Tell Ari what this page shows. Identifiers only; the server verifies them.
useAriPageContext({
	pageType: 'dashboard' | 'scan_new' | 'scan_report' | 'history' | 'brand_awareness' | 'pricing' | 'other',
	scanId?: string | null,          // uuid
	websiteDomain?: string | null,
	selectedIssueId?: string | null,
	formId?: FormTarget | null,      // usually derived from registered forms
	actions?: ActionType[],
});
<AriPageContextSetter pageType='pricing' />   // same, for server components

// Let Ari propose values for a form. The adapter wraps the page's own React
// state; Ari never touches the DOM, never submits.
useAriForm('scan_url' | 'website_rewrite' | 'brand_check', {
	getValues: () => Record<string, string>,
	setValues: (values: Record<string, string>) => void,
	submit?: () => void,             // the form's own submit; only ever called from a user click
});

// Open the panel, optionally about an issue or with a question.
const ari = useAskAri();             // { open(opts), available }
ari.open({ prompt?, issueId?, scanId?, issueTitle? });
```

Rules for the hooks:
- **Ownership:** the last page to call `useAriPageContext` owns the context, and unmounting clears it only if that page still owns it.
- **Selected issue:** cleared on navigation.
- **Prompts:** `open({ prompt })` sends the prompt once, when the panel opens. `open({ issueId })` without a prompt only selects the issue and shows the issue suggestions.

Registered pages:

| Page | Context | Form |
|---|---|---|
| `/dashboard` | `dashboard` | none |
| `/scan` | `scan_new` | `scan_url` (url) |
| `/scan/[id]` | `scan_report` + scanId + domain (`ScanResultsClient`) | `website_rewrite` (`RewriteTester`; `submit` is its own `run`) |
| `/history` | `history` | none |
| `/brand-awareness` | `brand_awareness` | `brand_check` (website, business name, handle and bio per platform) |
| `/pricing` | `pricing` | none |

## 4. Page context: trust model

The browser sends `context` with each chat message. The server treats it as a hint and handles it in two steps.

**Step 1: `parsePageContext`.** This is a closed shape:
- an unknown key rejects the whole context, which is then ignored;
- each identifier is format-checked (uuid, domain, issue id, route, form id);
- actions are filtered to the registry;
- `formValues` are allowlisted to the registered fields of that form and cut to their limits. Passwords, emails, tokens and unknown fields are dropped.

**Step 2: `verifyPageContext(scope, ctx, legacyScanId)`.** It checks the context against the signed-in user's data:
- `scanId` is kept only if it is one of the user's scans (`getScanOverview`, which uses RLS plus a `user_id` filter);
- `selectedIssueId` is kept only if it exists in that scan (`getIssue`);
- `websiteDomain` is kept only if it is that scan's domain or one of the user's scanned domains;
- anything that fails is dropped silently. It is never echoed, and it causes no error.

Only verified facts go into the per-turn context block (`contextBlock`), which is part of the user message. The system prompt stays fixed. The block includes:
- the page type and ids;
- the domain;
- the scoring version;
- which form is on the page.

Issue titles and other text derived from the website are not inlined; the model reads them through `get_issue` and similar tools.

Current form values are user-typed text. They are wrapped in `fence('form_values', …)` and covered by the `UNTRUSTED_RULE` in the system prompt.

Scores, plan and ownership always come from the database, never from the context.

Suggested questions come from `suggestionsFor(ctx)`, in this order: the issue questions (when an issue is selected), the page's list (the owner's list in `PAGE_SUGGESTIONS`), then the rewrite questions (when the rewrite form is present). AI Visibility is never suggested.

## 5. Form actions

### 5.1 Action registry (`lib/agent/actions.ts`)

| Target | Page | Fields (max chars) | `submit` |
|---|---|---|---|
| `scan_url` | `/scan` | `url` (url, 2048) | none (the user presses Scan) |
| `website_rewrite` | report page (`/scan/[id]`) | `headline` 200, `subheadline` 400, `cta` 80 | `RewriteTester.run` (user click only) |
| `brand_check` | `/brand-awareness` | `websiteUrl` (url, 2048), `businessName` 200, `<platform>_handle` 100, `<platform>_bio` 2000 for instagram, linkedin, facebook, twitter, tiktok, youtube | none |

Action types:
- `populate_form`;
- `propose_rewrite_test`, which is only valid for `website_rewrite`;
- `propose_scan` (existing scan proposal card);
- `navigate_report` (the `open_report` tool, which shows a link card).

Validators:
- **`validateFormFields`**: the target must be known, and so must every field. Values must be strings. Control characters are stripped and values are trimmed. Values must be within the limit, and URL fields must be http(s) without credentials (`safeHttpUrl`). At least one field is required.
- **`validateProposal`**: the full card check. `requiresConfirmation` is always forced to `true`.
- **`allowlistFormValues`**: used for context values.
- **`overwrites(current, next)`**: lists the fields where the user typed something different.

### 5.2 Tools (`lib/agent/tools.ts`)

All tools follow the same rules:
- they run through `executeTool` (closed schema, rate limit, timeout, safe errors);
- they read through `UserScope`;
- none of them writes, spends or submits.

| Tool | Does |
|---|---|
| `get_issue {scan_id, issue_id}` | One issue of the user's scan |
| `get_plan_options {}` | Plan catalogue (from `lib/entitlements`) and the current plan. Read-only. |
| `open_report {scan_id, reason}` | `report_link` card for the user's own scan |
| `propose_scan_url_fill {url, reason}` | `form_action` card for `scan_url` |
| `propose_rewrite_fill {headline, subheadline?, cta?, scan_id?, mode: fill\|fill_and_test, reason}` | `form_action` card. `scan_id` is verified as the user's. |
| `propose_brand_fill {websiteUrl?, businessName?, <platform>_handle?, <platform>_bio?, reason}` | `form_action` card for `brand_check` |

### 5.3 Client workflow (`FormActionCardView`)

1. The card re-validates the proposal with `validateProposal`, whatever the server sent. An invalid card cannot be applied.
2. **Preview:** each proposed value is shown, with the current value struck through.
3. **Apply** needs a click. If any field already holds different text, an explicit "Replace / Keep mine" confirmation appears.
4. Values go into the page's React state through the registered adapter. A toast and the card both offer **Undo**, which restores the previous values.
5. Nothing is submitted. For `propose_rewrite_test`, a "Score this rewrite" button appears after Apply and calls the form's own `submit`. That submit uses the same API call, the same server limits and entitlements, and the same user click.
6. If the form isn't on the current page (for example on `/agent`), the card shows "Open &lt;page&gt;" instead (the report path for rewrites).

## 6. Concurrency

**Server turn lock.**
- The lock is `agent_conversations.turn_started_at`.
- `claimTurn` is one atomic conditional update: `turn_started_at is null OR < now − 5 min`.
- `createConversation` inserts a new conversation already claimed.
- The lock is released in `finally` after the stream, and also on context or history errors.
- A second request for a running conversation gets `409 { busy: true }`.
- A claim older than 5 minutes (a crashed instance) is treated as stale.

**Only complete turns are saved.** A turn that was stopped, errored or refused writes nothing, so there is never a dangling `tool_use` and never an unanswered question.

**Cross-window sync.** The channel is `BroadcastChannel('ari-agent')`, with these messages:
- `turn_start` / `turn_end` carry a conversation id;
- `changed` is sent after a rename or delete.

How other interfaces react:
- an interface showing the same conversation goes into "busy";
- when that turn ends, it reloads the conversation silently;
- lists reload on every turn end and on `changed`.

## 7. Diagnostics

Every agent 503 or 500 writes a log line with a non-sensitive `cause` field. The possible values are:
- `db_missing_table:PGRST205`
- `db_missing_column:42703`
- `db_permission:42501`
- `db_unreachable`
- `config_missing:ANTHROPIC_API_KEY`
- `provider_<status>`, `provider_timeout`, `provider_refusal`
- `rate_limit_store_unavailable`

The client always gets a short human message. Outside production, a `db_missing_*` cause also returns a `hint` naming the migrations to apply.

`pnpm agent:doctor` (`scripts/agent-doctor.ts`) is a read-only check. It uses only `SELECT … LIMIT 1` and GET requests, and prints no secrets, URLs or rows. It checks:
- env var names;
- that the agent tables are reachable with the service role and refused for anon;
- the Phase 02.2 columns;
- `GET /v1/models/<model>`.

It exits 1 if any check fails.

## 8. Limits and cost

**Chat limits.** Chat uses `rateLimitAll([...per-minute, per-day], { failClosed: true })`:
- if the shared store errors, or production has no shared store, the request is refused with a 503 and is never counted per instance;
- the tool-call limit also fails closed.

**Cost logging.** Every turn writes a log line with these fields:
- `steps`
- `complete`
- `saved`
- `inputTokens`
- `outputTokens`
- `cacheReadTokens`
- `cacheWriteTokens`
- `estCostUsd` (Opus 5.5 list prices: $4 input, $20 output, $0.20 cache read, $5 cache write per million tokens)

Cache token counts are also saved on `agent_messages`.

## 8a. Rendering and responsive layout (Phase 02.3)

**One renderer.** `/agent` and the side panel both render replies through `ChatView`'s `MessageList` → `RichText` → `app/components/agent/Markdown.tsx`. There is no second renderer.

- **Library:** `react-markdown` 10 + `remark-gfm` 4 (added in Phase 02.3). Reason: GFM tables, nested lists, blockquotes and code fences need a real parser; the old hand-written line parser showed tables as raw pipes. Both libraries render to React elements (no `dangerouslySetInnerHTML`).
- **Cost:** about 157 KB minified / 47 KB gzip, in its own chunk. `RichText` loads it with `React.lazy`, so it is fetched only when a reply is on screen (verified in a production build: not loaded on the dashboard with the panel closed). Until it loads, the reply shows as plain escaped text.
- **Safety:**
  - `skipHtml`, and no `rehype-raw`: raw HTML in a reply is never rendered;
  - only the elements in `ALLOWED_ELEMENTS` (`markdownText.ts`) are produced; images and task-list checkboxes are dropped (their text is kept);
  - links: `urlTransform` + the `a` component allow only AriClear pages (`isAllowedLink` in `lib/agent/display.ts`: `/scan/<uuid>`, `/history`, `/dashboard`, `/pricing`, `/scan`, `/agent`). External sites, `javascript:`, `data:` and protocol-relative targets are shown as plain words. Bare URLs are not auto-linked.
- **Streaming** (`prepareMarkdown(text, streaming)`), applied only to the last text part of the message that is still streaming:
  - an unterminated code fence is closed for rendering;
  - on the last line, a dangling `**` or unmatched backtick is closed (or a lone trailing `**` removed);
  - a link whose target is still arriving shows only its text;
  - tables need nothing special: a header row alone is a paragraph until its delimiter row arrives.
  Finished messages are rendered exactly as saved.
- **Overflow:** paragraphs and list items wrap anywhere; code blocks and tables scroll sideways inside their own box (`role="region"`, focusable, so keyboard users can scroll). Table columns keep their natural width (cells wrap at 18rem).

**Cards follow their container, not the viewport.** Each card (`Shell` in `app/agent/components/Cards.tsx`) is an `@container`. Score grids use `grid-cols-1 @3xs:grid-cols-2 @lg:grid-cols-4`: 4 columns from 32rem of card width (wide `/agent`), 2 in the side panel, 1 on a 390px phone page (2 in the mobile drawer). Labels wrap; nothing is truncated with an ellipsis.

**Scoring versions in cards.** `scan_summary`, `scan_history` and the new `portfolio` card show a "Legacy scoring (v1)" tag for v1 scans. When the scans in a card use different methods, the card says they are not directly comparable and suggests rescanning legacy sites; it never ranks, averages or shows a change across versions. Cards saved before Phase 02.3 have no version and get no tag (nothing is guessed).

**Accessibility.** The message list is `role="log"` with `aria-busy` while streaming; the composer textarea and Stop/Send buttons have labels and visible focus rings; Escape closes the side panel (except while typing in an input); the mobile drawer uses `dvh` so the composer stays above mobile browser bars.

**Verified** (local stack, headless Chrome, 2026-12-05) at 1440, 820 and 390 px: no page or panel overflow, no clipped score labels, tables scroll inside their box. Screenshots: `docs/phases/screenshots/phase-02.3/`. Tests: `tests/unit/agent-markdown.test.ts`.

## 9. Not built (PROPOSED)

- Auto-submission of any form. This will not be built: every submit needs a user click.
- Filling forms on pages other than the three registered targets.
- AI Visibility answers. Ari says it is not measured.
- Server-side persistence of the panel width or open state. Today they live in localStorage and memory only.
