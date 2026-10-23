# Phase 02.2: QA remediation and contextual agentic experience — completion report

**Status:** **closed** (see "Closure" at the end). Committed by the owner in `f751e8c` and `6614a94`, which were deployed to production on 2026-12-05.
**Date:** 2026-12-05.
**Brief:** the owner's "Phase 02.2" addendum, written after the manual QA ([MANUAL-QA-2026-12-05.md](../qa/MANUAL-QA-2026-12-05.md)).

**Gates on the final tree:**

| Gate | Result |
|---|---|
| `pnpm lint` | 0 errors, 0 warnings |
| `pnpm typecheck` | 0 errors |
| `pnpm test` | 234 tests in 21 files, all passing |
| `pnpm build` | passes |

## WS1. Ari Agent 503

- **Root cause (verified read-only on 2026-12-05):** the production database has no `agent_conversations` / `agent_messages` tables. Migration `20261204000000_ari_agent.sql` was never applied.
  - PostgREST returns `PGRST205` for both tables, with both the anon and the service-role key; `scans` returns 200.
  - The Anthropic key and `claude-opus-5-5` are valid (`GET /v1/models` → 200).
- **Why it was hidden:** every database error was logged as `unavailable`.
- **Fix in code:**
  - 5xx logs now carry a `cause`: `db_missing_table:PGRST205`, `db_missing_column:42703`, `db_permission:42501`, `db_unreachable`, `config_missing:ANTHROPIC_API_KEY`, `provider_<status>`, `provider_timeout`, `rate_limit_store_unavailable`. No ids and no raw text.
  - Outside production, a 503 caused by a missing table returns a `hint` naming the migrations.
  - `pnpm agent:doctor` (`scripts/agent-doctor.ts`) is a read-only check of the env names, tables, columns and model.
- **Fix in production (owner):** apply the two migrations (section "Owner actions").
- **Live verification:** done against a local Supabase (Docker) with every migration applied, using the real Claude API (8 turns, about $0.40). Results:
  - create, stream and reload all work;
  - a form card persists after reload;
  - rename works;
  - delete works and leaves no orphaned messages;
  - stop mid-stream saves nothing and releases the lock;
  - a duplicate concurrent POST gets one 200 and one 409 `busy`;
  - the free daily cap gives 429;
  - user B gets 404 on all four methods for user A's conversation;
  - with B's own token, RLS shows none of A's rows and refuses writes;
  - A's scan id planted in B's page context is dropped.
- **Not verified:** the doctor was **not** run against production, because that needs the owner's go-ahead.

## WS2. Analysis accuracy (scoring v2)

Full description: [SCORING-ENGINE.md](../architecture/SCORING-ENGINE.md).

- **Terminology:** Human Understanding, AI Understanding and AI Understanding Score are used across the app, PDF, e-mail, agent, marketing, `llms.txt`, the OG card and metadata.
  - Removed: the unsourced "70%+ of AI answers skip uncited sites" stat, and the "cite you" / "works for ChatGPT" claims.
  - "How it works" now says the scan does not measure AI mentions or citations.
- **Taxonomy:** `lib/analysis/taxonomy.ts` has 14 categories, severities, confidences and a priority order.
  - The model may use only the 9 semantic categories.
  - Accessibility, technical SEO, crawler access and structured data come only from checks.
- **Evidence:**
  - one fetch, parsed into `SiteEvidence` (JSON-LD, meta, headings, canonical, robots, sitemap, llms.txt);
  - quotes are verified against the page; unverified quotes are removed and the finding is marked inferred;
  - absence claims are dropped on truncated pages, and "missing" keywords that are on the page are removed;
  - a side fetch that fails becomes `unknown` (shown as "Could not check").
- **Scoring:**
  - 6 + 6 rubric criteria. 8 are rated 0–4 with quotes; a rating of 3 or more without a verified quote is capped at 2. 4 are measured.
  - Points are summed in code, and there is no anchoring in any prompt (full scan, demo, rewrite test).
  - Scans store `scoring_version` and `analysis` (the breakdown).
  - v1 and v2 scores are never compared: dashboard delta, history trend (a break marker), digest, rescan and agent.
- **Eval:** `pnpm eval -- --set=fixtures` runs 6 labelled fixtures in `tests/fixtures/sites/`. Results:
  - repeatability: mean SD 1.4 (human) and 0.6 (AI);
  - ordering: 100% ordered pairs on both pillars;
  - high–low gap: 75 (human) and 61 (AI);
  - tier accuracy: 10/12;
  - ariclear.com: identical across 3 runs (65 / 87 / 76 / technical 100).

## WS3. PDF

- **Rebuilt** on the canonical model (`lib/report/canonical.ts`, which is also used by the report page, the agent and history). Layout is measured (`lib/report/pdfLayout.ts`).
- **Sections:** executive summary, Human Understanding, AI Understanding, technical findings, recommendations and checklist. The cover has an "AI Visibility: not measured" box.
- **Empty tables:** caused by jspdf-autotable not attaching to `doc` in the ESM build. Fixed by calling it as a function.
- **QA findings:** every one is mapped to its fix in the QA doc.
- **Samples:** `docs/qa/pdf-before-after/`. The legacy sample went from 7 to 4 pages; the v2 sample has 5; a stress test with 40 long issues paginates cleanly.

## WS4. Global Ari assistant

Full description: [AGENTIC-UI.md](../architecture/AGENTIC-UI.md).

- **Panel:**
  - a floating "Ask Ari" button opens a resizable right panel (a drawer on mobile);
  - it has the conversation picker, streaming, stop and tool indicators;
  - "Expand" opens `/agent`;
  - one backend and one history; tabs stay in sync via BroadcastChannel;
  - double submissions are blocked on both the client and the server (turn lock).
- **Page context:** `useAriPageContext` gives a typed context. The server parses it against a closed schema, then verifies it against the user's own data.
- **Suggestions:** per page (dashboard, new scan, report, a selected issue, rewrite, history, brand, pricing). "Ask Ari about this issue" appears on every issue.

## WS5. Agent-assisted forms

- **Registry:** `lib/agent/actions.ts` covers three forms (`scan_url`, `website_rewrite`, `brand_check`) with allowlisted fields and caps.
- **Tools:** `propose_scan_url_fill`, `propose_rewrite_fill`, `propose_brand_fill`. They also join `get_issue`, `get_plan_options` and `open_report`.
- **Flow:** preview → Apply → Replace or Keep → Undo.
- **Guarantees:** no auto-submit, no access to arbitrary DOM or fields, and validation on both server and client.

## WS6. Security

- **Rate limits fail closed** (503 when the shared store is down, or missing in production) for the scan, rewrite-test, brand-check, demo-scan, agent chat and agent tool calls.
- **Proposals:** ownership is checked on every tool and every proposal.
- **Untrusted input:** page context and form values are untrusted. They are allowlisted, capped and fenced.
- **Turn lock and cancellation:** see WS1.
- **Cost:** cache read and write tokens are stored, and the cost estimate is in the `turn` log.
- **No invented data:** no visibility, competitors, citations or breakdowns are invented; legacy scans explain why no breakdown exists.

Details: [SECURITY.md §2b](../security/SECURITY.md).

## Files

**Added:**
- `lib/analysis/`: `taxonomy.ts`, `siteEvidence.ts`, `evidenceCheck.ts`
- `lib/scoring/`: `rubric.ts`, `types.ts`
- `lib/report/`: `canonical.ts`, `pdfLayout.ts`, `liveTechnical.ts`
- `lib/agent/`: `actions.ts`, `pageContext.ts`, `panelState.ts`, `sync.ts`, `cost.ts`, `services/context.ts`, `services/plans.ts`
- `app/components/agent/`: `AriContext.tsx`, `AriPanel.tsx`, `FormActionCard.tsx`, `useAgentChat.ts`
- `app/scan/[id]/ScoreBreakdown.tsx`
- scripts: `scripts/agent-doctor.ts`, `scripts/pdf-samples.ts`
- migration: `supabase/migrations/20261205000000_scoring_v2_and_agent_turns.sql` (**NOT APPLIED**)
- `tests/fixtures/sites/*` (6 pages plus `labels.json`)
- tests in `tests/unit/`: `scoring`, `report-canonical`, `report-pdf`, `agent-actions`, `agent-context`, `rateLimit-failclosed`
- `tests/api/report-route.test.ts`
- docs: `docs/architecture/SCORING-ENGINE.md`, `docs/architecture/AGENTIC-UI.md`, `docs/qa/MANUAL-QA-2026-12-05.md`, `docs/qa/pdf-before-after/*`, `docs/phases/screenshots/phase-02.2/*`, this file

**Removed:** `lib/report/build.ts`, `lib/report/types.ts` (replaced by the canonical model).

**Modified:**
- scan pipeline: `runScan`, `scanRow`, `reportPrompt`, `claudeScan`, `combineReports`, `technicalChecks`
- routes: analyze, demo-scan, rewrite-test, brand-awareness, the scan report route, cron rescan, the agent routes
- agent: `lib/agent/*`
- report page: `app/scan/[id]/*`
- pages: dashboard, history (+ trend), scan, brand, pricing, layout
- marketing sections, `llms.txt`, OG card
- `lib/email/digest.ts`, `lib/security/rateLimit.ts`, `scripts/eval/run.ts`, `package.json` (one script)
- tests and docs listed in AGENTS.md §4

**Dependencies:** none added. **Env vars:** none added.

## Owner actions

1. Apply `supabase/migrations/20261204000000_ari_agent.sql`, then `20261205000000_scoring_v2_and_agent_turns.sql`, in the Supabase SQL Editor. Run the verify queries in each header.
2. Run `pnpm agent:doctor` against production (read-only). It should be all OK.
3. Re-check the list in [MANUAL-QA-2026-12-05.md §5](../qa/MANUAL-QA-2026-12-05.md) after deploy.
4. Credentials: delete `google-tts-credentials.json` and revoke that key in Google Cloud. Revoke the other unused keys (SECURITY §4). Agents did not touch them.

## Open items

- **Fixture labels:** written by the developer. They need independent raters before accuracy numbers are quoted (SECURITY O15).
- **Daily cap:** the agent's daily cap counts rejected requests (O14). Your decision.
- **Retention:** no retention period has been set for Ari conversations (O12).
- **History average:** the "Average score" tile on `/history` averages v1 and v2 scans together. It is a small display issue: deltas and trends are already separated.
- **Cache write:** each new conversation pays about a $0.03 cache write.
- **Not measured:** performance (Core Web Vitals).

## Not done (by design)

No Phase 03 work, no AI Visibility, no MCP, no second chatbot backend, no subscription changes, no destructive migrations, no deploy.

## Closure (2026-12-05, recorded in Phase 02.3)

- **Commits and deploys:** the owner committed the work as `f751e8c` ("Fixing") and `6614a94` ("Update phase 2"). Both were pushed to `main` and auto-deployed to Production by Vercel at 17:30 and 17:39 UTC. The first was pushed while this phase was still being written. See SECURITY.md §2c.
- **Migrations:** the owner applied `20261204000000` and `20261205000000`. `pnpm agent:doctor` against production: 16 of 16 OK. The 503 is resolved, and Ari answers in the owner's flow.
- **Still open from this phase:**
  - confirm that `record_scan` writes `scoring_version` (DATABASE-ENVIRONMENTS.md §4);
  - repair the CLI migration history (§5).
- **Open items above, now resolved in Phase 02.3:**
  - O14: rejected requests no longer use the daily cap;
  - the History average uses current-method scans only.

  The rest stays open and is tracked in [QA-BACKLOG.md](../qa/QA-BACKLOG.md).
