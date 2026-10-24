# QA backlog

All open QA items in one list. Update this file whenever an item is found, fixed or re-checked.
Sources: [MANUAL-QA-2026-12-05.md](MANUAL-QA-2026-12-05.md), the Phase 02.3 brief, the 2026-12-11 manual QA findings (BUG-020 to BUG-025), and [SECURITY.md](../security/SECURITY.md).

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

## 2026-12-11 manual QA (ariclear.com v2 PDF: 81 / Human 74 / AI 87 / technical 100), uncommitted

Verified first (read-only, production): the 2026-12-11 scan row has `scoring_version = 2`, an `analysis` with breakdown and 16 checks, and scores 81 / 74 / 87 / 100. Built through `canonicalFromScanRow` and `buildScanPdf`, the PDF shows the same values (6 pages, 3 issues, 16 of 16 checks passing). The legacy fixture (shaped like the 2026-12-05 row) still renders.

| # | Item | Status | Root cause and change |
|---|---|---|---|
| BUG-020 | AI Understanding 87 with no AI issue to explain the 13 lost points | verify | Lost points had no issue unless the model or a failed check filed one. Now: criteria store `gap` and `fix`; every lost AI point not covered by a check or AI model issue becomes a `gap-…` issue with a recommendation (`deductionIssues`, `lib/analysis/scanRow.ts`). The report and PDF print "Points lost" and "To earn them" per criterion. **Existing scans** get the explanation in the breakdown only (no new issues are added to saved rows); new scans get the issues. |
| BUG-021 | SaaS site loses points for no physical location | decision | Scoring v2 does not depend on business type. Not changed (that needs scoring v3). The address/phone/hours fix now says online-only businesses may not earn those points. **PROPOSED** business-type profiles: SCORING-ENGINE.md §10. |
| BUG-022 | "Primary CTA is visually weak compared to other links" shown as confirmed evidence | verify | The sentence is on ariclear.com: it is sample text in the hero preview card (`HeroPreviewCard.tsx`), so quote verification passed. Now: (1) the card is marked `data-nosnippet` and the extractor skips such elements; (2) visual claims are dropped from new scans and flagged on old ones; (3) a model finding is never `confirmed`: evidence kinds `page_text`, `measurement`, `inference` (and `visual`, reserved) are shown instead; (4) the prompt forbids visual claims and demo content as evidence. |
| BUG-023 | Generic suggested headline ("Unlock Your Website's Potential…") | verify | Prompt rules: headline states offering + audience or concrete result, no buzzwords; subheadline gives audience, deliverable and one proof point from the page; CTA is verb + outcome, 2–6 words; the model checks its copy against the clarity criteria. `copyWarnings` flags buzzwords and long copy in the report and PDF (it flags the Dec 11 headline). Copy quality still needs a manual look on a real scan. |
| BUG-024 | Trust issue ticked done but still shown in findings and action plan | verify | The tick was saved (`checked: true` in the row); the report did not separate a user's tick from a verified fix, and plan steps were not linked to issues. Now: "Marked done by you — not yet verified" on the issue, the checklist and linked plan steps (`linkStepToIssue`; on the Dec 11 row "Enhance Trust Signals" links to the trust issue). **PROPOSED** lifecycle with rescan verification: SCORING-ENGINE.md §11. |
| BUG-025 | Breakdown does not show every check or why points were lost; rounding unclear | verify | Every sub-check (including "could not check (not counted)") listed per measured criterion in the report and PDF, also for older rows (read from evidence lines); "Rated X of 4" plus gap and fix for model criteria; the overall formula printed ("(74 + 87) / 2 = 80.5, rounded to 81"). Rounding documented in SCORING-ENGINE.md §3. |
| B1 | `record_scan` writes `scoring_version` in production | fixed | Confirmed on the 2026-12-11 row. |

## Open

| # | Item | Status | Notes |
|---|---|---|---|
| B2 | Reconcile the CLI migration history | open (owner) | `supabase migration repair` (B1 is confirmed; DATABASE-ENVIRONMENTS.md §5) |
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

## Manual QA checklist for the 2026-12-11 fixes

- [ ] Open the 2026-12-11 ariclear.com report: Score breakdown lists every sub-check; Structured data shows "Points lost (3): Business details … 0 of 3" with the fix; the formula line reads "(74 + 87) / 2 = 80.5, rounded to 81".
- [ ] Same report: the CTA issue shows "Quote found on the page" plus the caution that it describes how the page looks; no issue says "Measured" unless it came from a check.
- [ ] Tick an issue: it reads "Marked done by you. Not yet verified"; reload, the tick persists; the linked action-plan step says the same.
- [ ] Download the PDF: the same values as the page, the formula on the cover, checklist cells "Marked done" / "Open".
- [ ] Run a new scan of ariclear.com (after deploy): no finding quotes the hero preview card; any lost AI point has an issue with a fix; the suggested headline names the offering and audience (compare with "Unlock Your Website's Potential…").
- [ ] Open a legacy (v1) report and its PDF: unchanged, no breakdown, no copy note.
- [ ] Homepage hero preview card looks unchanged (it only gained `data-nosnippet`).

