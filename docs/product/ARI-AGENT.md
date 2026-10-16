# Ari Agent

Ari Agent is AriClear's conversational layer. It connects the existing capabilities through chat. It is **not** a separate product, and it does **not** have its own analysis engine: it uses the same services, data, permissions and plan limits as the dashboard.

Status labels:
- **IMPLEMENTED (beta):** built in Phase 02 and extended in Phase 02.2 (assistant on every page, form help). It goes live once the owner applies migrations `20261204000000_ari_agent.sql` and `20261205000000_scoring_v2_and_agent_turns.sql`. Their absence is the cause of the production 503.
- **PLANNED:** on the roadmap, not built.

Architecture: [AGENT-ARCHITECTURE.md](../architecture/AGENT-ARCHITECTURE.md).

## Two ways to use AriClear

| | Dashboard and reports | Ari Agent |
|---|---|---|
| Best for | scanning a URL, scanning the whole report, ticking off fixes, downloading the PDF | "what does this mean?", "what first?", "what changed?", rewriting copy |
| Status | IMPLEMENTED | IMPLEMENTED (beta) |

Both use the same data and limits. The direct URL scan on `/scan` is unchanged. Ari complements the dashboard and does not replace it.

## What Ari can do today (IMPLEMENTED, beta)

- **Understand the account:** the plan, tracked websites and the latest scan of each, sent as context with every message.
- **Answer questions about reports:** latest scan, any saved scan, scan history.
- **Explain Human Understanding findings:** first impression, value proposition, audience, confusions, top issues and fixes.
- **Explain AI Understanding findings:** how AI summarises the site, missing keywords, structured-data suggestions, technical score.
- **Compare scans** of the same site over time.
- **Prioritise:** read the saved action plan and say what to do first.
- **Rewrite website content:** headlines, descriptions and calls to action, as text to paste. Ari never edits the website.
- **Show structured results:** score cards, a history table and the action plan, each linking to the report.
- **Propose a new scan:** a card with a "Run this scan" button. Nothing runs until the user presses it, and then it is a normal scan with the usual plan limits.
- **Explain one issue** (`get_issue`): its evidence, why it matters and how to fix it. Opened from "Ask Ari about this issue" on the report.
- **Explain the score breakdown:** the points per criterion for v2 scans. For older scans Ari says that no breakdown was stored, instead of inventing one. It never compares scores from different scoring versions.
- **Help fill forms (Phase 02.2):** Ari proposes values for the scan URL form, the rewrite tester (headline, subheadline, CTA) and the brand check. A card shows the values; the user presses **Apply**, chooses Replace or Keep for text already typed, and can **Undo**. Ari never submits a form or runs anything; the user presses the form's own button.
- **Plans and navigation:** explains the plans (`get_plan_options`) and links to a report (`open_report`).

## Where to find Ari

- **Everywhere (Phase 02.2):** a floating "Ask Ari" button on signed-in pages opens a resizable side panel (a drawer on mobile). It shares conversations with `/agent` ("Expand" opens the full page), shows which page it is looking at, and suggests questions for that page: dashboard, new scan, report, a selected issue, history, brand check, pricing. See [AGENTIC-UI.md](../architecture/AGENTIC-UI.md).
- **Navigation:** "Ask Ari" in the signed-in nav, which opens `/agent`.
- **Dashboard:** "What should I improve next?"
- **Scan report:** "Explain this report", "Help me fix the top issue", "Compare with my previous scan". These open Ari focused on that scan.
- **On `/agent`:** suggested starters, conversation history (rename, delete with confirmation) and "New conversation".

## What Ari does not do (yet)

| Capability | Status |
|---|---|
| AI visibility measurement (mentions, citations in AI search) | PLANNED (pillar 3). Ari says it is not available and never estimates it |
| Competitor comparison | PLANNED |
| Monitoring and alerts set up from chat | PLANNED; will need explicit approval |
| Changing the website, plan, billing or settings | not planned for the agent |
| Running a scan or submitting a form by itself | never: the user presses the button |

## Limits and cost

- **Who:** every signed-in account.
- **Daily messages:** free (or expired) accounts get 15 messages per day (`AI_AGENT_MESSAGES_PER_DAY_FREE`; 0 makes Ari paid-only). Paid plans get 100 per day (`AI_AGENT_MESSAGES_PER_DAY_PAID`).
- **Per minute:** 10 messages; 40 tool calls.
- **Conversations:** up to 200 saved messages each (about 30–60 questions); then the user starts a new one.
- **Model:** Claude Opus 5.5 (owner decision), configurable with `ANTHROPIC_AGENT_MODEL`. Rough cost is $0.03–0.08 per question with prompt caching.

## Long-term direction (PLANNED)

Ari becomes the way to drive all three pillars:
- run measurements with the user's approval;
- read AI Visibility results and competitors;
- build improvement plans;
- set up monitoring with explicit consent.

The same tools are planned to be available to other AI assistants through an authenticated MCP server ([AGENT-ARCHITECTURE.md §7](../architecture/AGENT-ARCHITECTURE.md)).
