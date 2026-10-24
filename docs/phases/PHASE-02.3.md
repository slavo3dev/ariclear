# Phase 02.3: Final stabilization and agent UI fixes — completion report

**Status:** in review, waiting for your manual QA. Uncommitted on `main` (base `6614a94`). Nothing was committed, pushed or deployed. No migration was run.
**Date:** 2026-12-05.

**Gates:**

| Gate | Result |
|---|---|
| `pnpm lint` | 0 errors, 0 warnings |
| `pnpm typecheck` | 0 errors |
| `pnpm test` | 271 tests in 25 files, all passing (37 new) |
| `pnpm build` | passes |

## 1. Markdown rendering

- **Shared renderer:** `app/components/agent/Markdown.tsx` is used by both `/agent` and the side panel (through `RichText`, loaded lazily).
- **What it renders:** GFM tables, headings, lists, emphasis, blockquotes, inline code and code blocks.
- **Safety:**
  - raw HTML is skipped (no `rehype-raw`);
  - only allowlisted elements are produced, so no images and no checkboxes;
  - links only go to AriClear pages (`isAllowedLink`); anything else shows as plain words.
- **Streaming:** `prepareMarkdown` (`markdownText.ts`) applies only to the part still streaming. It closes an unterminated code fence and dangling bold or code, and hides half-written link targets.
- **New dependencies:**
  - `react-markdown` ^10.1.0 and `remark-gfm` ^4.0.1. The old line parser could not handle tables, quotes or code fences.
  - Bundle cost: 47 KB gzip, in its own chunk, loaded only when a reply is on screen.

## 2. Responsive agent components

- **Score grids** lay out by the card's own width (Tailwind container queries):
  - 4 columns from 32rem;
  - 2 in the panel and drawer;
  - 1 on a phone page.
- **Labels and overflow:** labels wrap and are never truncated. Tables and code scroll inside their own focusable box.
- **Panel:** Escape closes it, and the scroll area and `dvh` heights are fixed.
- **Controls:** Stop and Send have labels; the message list has `role="log"`.
- **`/agent` on phones:** two classes in `AgentClient.tsx` stop it from widening.
- **Browser check (headless Chrome, local QA stack):** at 390, 820 and 1440px, no overflow and no clipped labels. Screenshots are in `docs/phases/screenshots/phase-02.3/`. Ten come from a stored conversation; 11–13 come from live Claude turns.

## 3. Scoring-version awareness

- **Data:**
  - every scan given to Ari carries `scoringVersion`: the context block, `get_latest_scan`, `get_scan_history` and `get_portfolio`, plus their cards;
  - when versions differ, the context says so.
- **Prompt rules:** give each score with its version, compare findings rather than scores, never rank, average or call a change an improvement across versions, and suggest rescanning legacy sites.
- **Cards:** a "Legacy scoring (v1)" tag. History cards show no delta across versions. The portfolio card shows a mixed-version note.
- **`/history` Average Score:** current-method scans only, with a note on how many older scans were left out, or "—" when there are none (`lib/scans/stats.ts`).

## 4. Portfolio responses

- **New tool:** `get_portfolio` reads `lib/agent/services/portfolio.ts`, which reuses the workspace service. It returns, per site:
  - domain and latest date;
  - scoring version;
  - Human, AI, technical and overall scores;
  - open issues;
  - the report link, only when a scan exists.
- **Source:** all numbers come from saved scans. Nothing is ranked or averaged.
- **Live check:** Ari used it for "all my websites" and stated the mixed-version limitation (screenshot 13).

## 5. API requests

Measured on the local QA stack: load `/dashboard`, open the panel, send one message.

| Request | Before | After (dev / prod build) | Made by |
|---|---|---|---|
| `GET /api/auth/user` | 1 | 1 / 1 | `AuthProvider`; needed |
| `GET /api/subscription` | 2 | 1 / 1 | `Navbar` and `DashboardPage` now share one in-flight request (`lib/api/sharedGet.ts`; no cache, so never stale) |
| `GET /api/scans?limit=100` | 1 (full rows) | 1 / 1 (`view=summary`) | `DashboardPage`; summary columns only (scores, dates, issues, checklist, version). The brand page uses it too |
| `GET /api/agent/conversations` | 2 | 1 / 1 | the first is the panel opening (needed). The second was a refresh after each reply, now a local list update. Other tabs still reload on `turn_end` |
| `POST /api/agent/chat` | 1 | 1 / 1 | `AriPanel` composer |

No StrictMode double requests were seen in dev. No state-management dependency was added.

## 6. Analytics

- **When GA loads:** only when `NODE_ENV=production` and, on Vercel, `VERCEL_ENV=production`. GA's official opt-out flag is set on local hosts, so even a production build opened on localhost sends nothing (`lib/analyticsConfig.ts`, tested). Production analytics are unchanged.
- **Consent:** the app has no consent configuration yet (SECURITY O7). It stays open for Phase 03.

## 7. Migrations and environments

- **Production (`pnpm agent:doctor`, read-only, with your go-ahead):** 16 of 16 OK.
  - the agent tables and all new columns are present;
  - anon is refused;
  - the model is available.

  Ari saves messages, with cache token counts.
- **Not yet verified:** `record_scan` writing `scoring_version`. No scan has run since the migration. This is item B1 in the backlog.
- **Migration history:** the CLI history cannot be read without the database password. The repair commands are in [DATABASE-ENVIRONMENTS.md](../architecture/DATABASE-ENVIRONMENTS.md) §5, for you to run after B1. No migration was marked as applied.
- **Local QA database:** kept, and now reproducible from the repo with `bash scripts/localdb/setup.sh` (baseline plus migrations, ports 553xx). Its data is intact.
- **Documented:** local, staging (PROPOSED) and production in DATABASE-ENVIRONMENTS.md.

## 8. Security and reliability

- **Commit `f751e8c`:**
  - made with your git identity and back-dated timestamps;
  - pushed to `main` and auto-deployed to Production at 17:30 UTC, mid-phase;
  - followed by `6614a94` at 17:39 UTC;
  - no agent committed. Details are in SECURITY.md §2c.
- **Uncommitted changes:** preserved; nothing was reset or stashed.
- **Deployment history:** recorded from the GitHub deployments API.
- **Daily quota:** counted only for turns that run. Not counted for 404, full or busy requests; tested. A provider failure still counts (B8).
- **Rate limits:** fail-closed limits are unchanged.
- **Conversations:** persistence, ownership and cross-site context isolation are covered by tests and the earlier live check. The live portfolio turn kept the two sites apart.
- **Sessions and credentials:**
  - no production session or key was copied into QA files;
  - the unused credentials are all still in `.env`;
  - `google-tts-credentials.json` is still on disk, for you to revoke and delete.
- **New finding O16:** localhost development uses the production database.

## Files

**Added:**
- agent UI: `app/components/agent/Markdown.tsx`, `markdownText.ts`
- lib: `lib/agent/services/portfolio.ts`, `lib/api/sharedGet.ts`, `lib/analyticsConfig.ts`, `lib/scans/stats.ts`
- scripts: `scripts/localdb/config.toml`, `setup.sh`
- tests in `tests/unit/`: `agent-markdown`, `analyticsConfig`, `scan-stats`, `sharedGet`
- docs: `docs/architecture/DATABASE-ENVIRONMENTS.md`, `docs/qa/QA-BACKLOG.md`, this file, `docs/phases/screenshots/phase-02.3/*`

**Modified:**
- agent library: `lib/agent/chat.ts`, `prompt.ts`, `tools.ts`, `types.ts`, `actions.ts`, `services/scans.ts`, `services/workspace.ts`
- agent UI: `app/agent/components/{RichText,Cards,ChatView}.tsx`, `app/agent/AgentClient.tsx`, `app/components/agent/{AriPanel,FormActionCard}.tsx`, `useAgentChat.ts`
- other app code: `app/api/scans/route.ts`, `app/api/scans/stats/route.ts`, `app/dashboard/page.tsx`, `app/history/page.tsx`, `app/brand-awareness/page.tsx`, `app/components/layout/Navbar.tsx`, `app/layout.tsx`
- `package.json` and lockfile; `.env.example` (a comment only); `.gitignore` (`.localdb/`)
- tests: `tests/api/agent.test.ts`, `tests/unit/agent-tools.test.ts`, `agent-actions.test.ts`
- docs: AGENTS.md, SECURITY, CURRENT-ARCHITECTURE, AGENTIC-UI, ROADMAP, PHASE-02.2 (closure)

**Env vars:** none new. **Migrations:** none new.

## Open items

See [QA-BACKLOG.md](../qa/QA-BACKLOG.md): B1–B10, and the manual QA checklist at its end.

## Not done (by design)

No Phase 03, no AI Visibility, no deploy, no push, no commit.

## Addendum: 2026-12-11 manual QA remediation (BUG-020 to BUG-025)

Scope: focused fixes to the report and the evidence rules. The scoring maths and `SCORING_VERSION` (2) are unchanged; no migration. Details and status: [QA-BACKLOG.md](../qa/QA-BACKLOG.md); design: [SCORING-ENGINE.md](../architecture/SCORING-ENGINE.md) §3–5, §10–11.

**Changed**
- `lib/scoring/types.ts`, `lib/scoring/rubric.ts`: criteria carry `checks`, `gap`, `fix`; `SUB_FIX` recommendations per measured sub-check. Scores unchanged.
- `lib/analysis/reportPrompt.ts`: `gap`/`fix` required below a rating of 4; text-only rule (no visual claims); demo content is not evidence; stricter copy rules.
- `lib/analysis/findingRules.ts` (new): `isVisualClaim`, `copyWarnings`, `linkStepToIssue`.
- `lib/analysis/scanRow.ts`: model findings are `inferred` with evidence kind; visual claims dropped; `deductionIssues` (`gap-…`) explain every lost AI Understanding point.
- `lib/analysis/extractPage.ts`: skips `data-nosnippet`; `app/components/section/HeroPreviewCard.tsx` marked `data-nosnippet`.
- `lib/analysis/taxonomy.ts`: `EVIDENCE_KINDS` and labels; confidence labels "Measured" / "AI judgement" / "Not inspected".
- `lib/report/canonical.ts`: evidence kinds (older rows normalised), `visualClaim`, issue `status`, `copyWarnings`, `scoreMath`, sub-checks for older rows, action steps linked to issues.
- `lib/report/pdf.ts`, `app/scan/[id]/ScoreBreakdown.tsx`, `IssuesChecklist.tsx`, `ScanResultsClient.tsx`: every sub-check, points lost and how to earn them, the overall formula, evidence kinds, "Marked done by you — not yet verified", copy note, linked plan steps.
- `lib/agent/services/scans.ts`, `lib/agent/prompt.ts`: Ari sees evidence kind, gaps and fixes, and is told a tick is not a verified fix.
- `scripts/eval/run.ts`: reports visual claims dropped.

**Tests:** `tests/unit/finding-rules.test.ts`, `tests/unit/extract-page.test.ts` (new); additions to `scoring.test.ts`, `report-canonical.test.ts`, `report-pdf.test.ts`; `runScan.test.ts` updated (a measured structured-data gap is now an issue).

**Open:** BUG-021 business-type scoring (PROPOSED v3); issue lifecycle with rescan verification (PROPOSED); deduction issues are added to new scans only, not to saved rows.
