# QA backlog

All open QA items in one list. Update this file whenever an item is found, fixed or re-checked.
Sources: [MANUAL-QA-2026-12-05.md](MANUAL-QA-2026-12-05.md), the Phase 02.3 brief, and [SECURITY.md](../security/SECURITY.md).

Status values:
- **fixed**: in the code, with tests;
- **verify**: fixed, but needs your manual check after deploy;
- **open**: not started;
- **decision**: needs your call.

## Fixed in Phase 02.3 (uncommitted, needs your manual QA)

| # | Item | Status | Where |
|---|---|---|---|
| Q1 | Agent Markdown tables shown as raw text | verify | `app/components/agent/Markdown.tsx` (react-markdown + remark-gfm), used by `/agent` and the panel; tests in `agent-markdown.test.ts` |
| Q2 | Score card labels truncated in the assistant panel | verify | container queries in `app/agent/components/Cards.tsx`: 4 / 2 / 1 columns by card width |
| Q3 | Ari could compare or rank scores of different scoring versions | verify | `scoringVersion` on every scan given to Ari, a mixed-version note in the context and cards, prompt rules |
| Q4 | `/history` Average Score mixed v1 and v2 scans | verify | `lib/scans/stats.ts`: current-method scans only; "—" when none |
| Q5 | "All my websites" answers focused on one site | verify | `get_portfolio` tool and portfolio card (numbers from saved scans only) |
| Q6 | Duplicate `/api/subscription` request | fixed | `lib/api/sharedGet.ts`; now 1 request in both dev and production builds |
| Q7 | Second `/api/agent/conversations` request after each reply | fixed | local list update in `useAgentChat.ts`; now 1 request |
| Q8 | Dashboard loaded 100 full scan rows | fixed | `GET /api/scans?view=summary` (scores, dates, issues only) |
| Q9 | localhost and development traffic in production GA | fixed | `lib/analyticsConfig.ts`: production builds only, opt-out on local hosts |
| Q10 | Rejected Ari requests used the daily quota (SECURITY O14) | fixed | `lib/agent/chat.ts` |
| Q11 | Form Undo restored every field, not just the ones Ari changed | fixed | `applyFormProposal` / `undoFormProposal` in `lib/agent/actions.ts` |

## Open

| # | Item | Status | Notes |
|---|---|---|---|
| B1 | Confirm that `record_scan` writes `scoring_version` in production | verify | One scan, or the SQL in DATABASE-ENVIRONMENTS.md §4 |
| B2 | Reconcile the CLI migration history | open (owner) | `supabase migration repair`, after B1 (DATABASE-ENVIRONMENTS.md §5) |
| B3 | Local development uses the production database (SECURITY O16) | decision | Local QA stack, or a staging project |
| B4 | Unused credentials, including `google-tts-credentials.json` | open (owner) | SECURITY.md §4; agents never delete them |
| B5 | Consent banner / Consent Mode (SECURITY O7) | open | Phase 03 |
| B6 | Retention period for Ari conversations (O12) | decision | |
| B7 | Scoring fixtures labelled by the developer (O15) | open | Need independent raters |
| B8 | A turn that fails at the model provider still uses one daily message | decision | No refund mechanism in the rate limiter |
| B9 | Dashboard "Fixes left" adds up issues from scans of different scoring versions | open (low) | A count, not a score; the issue lists differ in kind between v1 and v2 |
| B10 | Back-dated commits pushed straight to `main` auto-deploy (seen with `f751e8c`) | decision | Recommend a branch plus a PR (CI) before production |

## Manual QA checklist for Phase 02.3

Run at about 390px, 820px and 1440px wide:
- [ ] `/agent` and the side panel: ask "Compare all my websites in a table". The table renders, scrolls inside its own box, and the page does not widen.
- [ ] The panel on dashboard and on a report: no truncated "Human Understanding" or "AI Understanding" labels.
- [ ] With one legacy and one new scan: Ari says the methods differ, does not rank, and suggests a rescan. The portfolio card shows the note.
- [ ] `/history`: Average Score shows "current method only" when older scans exist.
- [ ] Network tab on `/dashboard`, then send one Ari message: `auth/user` 1, `subscription` 1, `scans?…view=summary` 1, `agent/conversations` 1, `agent/chat` 1.
- [ ] On localhost there are no GA requests to `google-analytics.com` or `googletagmanager.com`. Production still sends them.
- [ ] Rewrite form: Apply, then Undo, restores only the proposed fields.
- [ ] Scan, PDF and report pages are unchanged.
