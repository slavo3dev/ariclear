# Product vision: AriClear 2.0

**Owner:** Prototype.NEXT LLC · **Status:** direction agreed. Phase 01 = foundation; Phase 02 = Ari Agent foundation (beta); Phase 02.2 = QA remediation, rubric scoring v2, Ari on every page. AI Visibility is **not built**.

Official positioning (Phase 02 addendum): three independent pillars, **Human Understanding**, **AI Understanding** and **AI Visibility**, reached through two interaction models, the **dashboard** and **Ari Agent**. Details: [PRODUCT-PILLARS.md](PRODUCT-PILLARS.md), [ARI-AGENT.md](ARI-AGENT.md).

## Today (implemented)

AriClear audits a single homepage. It asks whether a first-time visitor can tell what the business does, and whether an AI system can summarise and classify it.
- **Output:** scores, specific fixes, rewritten copy, technical checks for AI crawlers, re-scans and score history.
- **Customers:** founders, small businesses and agencies.
- **Pricing:** one-time 6-month plans.

See [CURRENT-ARCHITECTURE.md](../architecture/CURRENT-ARCHITECTURE.md).

- **Ari Agent (beta, Phase 02/02.2):** a chat at `/agent` and in a side panel on every signed-in page. It explains saved scans and single issues, compares scans (same scoring version only), prioritises fixes, helps rewrite copy, proposes values for forms (the user applies them) and can propose a new scan. It goes live once its migrations are applied.

**What it does not do today:** it never checks what AI assistants actually say. The AI Understanding Score measures whether the page can be read and classified (rubric points: two criteria assessed with quoted evidence, four measured from the HTML, robots.txt, sitemap and llms.txt). It is not a measure of AI visibility.

## Where we are going (PROPOSED)

**Three pillars, two ways in:**
- **Human Understanding:** do potential customers understand the business? Core today; keep improving it.
- **AI Understanding:** can AI systems read and classify it correctly? Core today; keep improving it.
- **AI Visibility:** do web-grounded AI search engines discover, mention, cite and recommend it? New; this is the next capability.

Visibility tracking is **added to** the understanding pillars; it does not replace them. The general website analysis stays available to every website. Every capability is reachable from both the dashboard and Ari Agent, with the same permissions, limits and data.

**The AI Visibility pillar, focused on local businesses.** It answers one question for a plumber in Austin, a dentist in Leeds or a restaurant group: *"When people ask ChatGPT, Perplexity, Gemini or Google's AI for a business like mine near them, am I mentioned, am I cited, and who is mentioned instead?"*

### Core jobs for the customer
1. **See** their visibility across AI engines for the questions their customers ask, by location.
2. **Understand** why competitors appear and they don't: citations, reviews, listings, website clarity, structured data.
3. **Fix** it with concrete, prioritised actions. The Human and AI Understanding analysis, technical checks and rewrite tester are the "fix" layer, and Ari Agent turns them into a plan.
4. **Track** progress weekly and get alerts when visibility changes.

### Target customers
- **Primary:** local service businesses with 1–10 locations (trades, health, legal, hospitality).
- **Secondary:** agencies managing many local clients, an evolution of the Legion plan.

### What stays from AriClear 1.x
- Human Understanding and AI Understanding analysis, as core pillars (not a side signal).
- The direct URL scan on `/scan` and the traditional dashboard.
- Technical AI-crawler checks (robots, llms.txt, JSON-LD), extended to `LocalBusiness` fields.
- Rewrite tester, PDF reports, score history, weekly re-scans.
- Accounts, plan enforcement, Stripe, security foundations.

### Success measures (PROPOSED)
- **Visibility score and share of voice:** measured per engine, prompt and location.
- **Citation rate:** how often the customer's own domain is cited.
- **Time to first insight:** under 10 minutes after onboarding.
- **Retention:** monthly logo retention, the most important number for a monitoring product.

## Principles
- Measure real answers, store the evidence (answer text and sources), and show it.
- Never claim a capability we don't have. Marketing copy follows the code.
- Keep costs visible per account. AI engine calls are the main cost.

Planned phases are in [ROADMAP.md](../roadmap/ROADMAP.md).
