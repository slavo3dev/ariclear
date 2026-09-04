# Product vision: AriClear 2.0

**Owner:** Prototype.NEXT LLC · **Status:** direction agreed, product **not built** (Phase 01 = foundation only).

## Today (implemented)

AriClear audits a single homepage. It asks whether a first-time visitor can tell what the business does, and whether an AI system can summarise and classify it.
- **Output:** scores, specific fixes, rewritten copy, technical checks for AI crawlers, re-scans and score history.
- **Customers:** founders, small businesses and agencies.
- **Pricing:** one-time 6-month plans.

See [CURRENT-ARCHITECTURE.md](../architecture/CURRENT-ARCHITECTURE.md).

**What it does not do today:** it never checks what AI assistants actually say. The "AI-SEO" score is a model's opinion of the page text.

## Where we are going (PROPOSED)

**An AI Visibility platform for local businesses.** It answers one question for a plumber in Austin, a dentist in Leeds or a restaurant group: *"When people ask ChatGPT, Perplexity, Gemini or Google's AI for a business like mine near them, am I mentioned, am I cited, and who is mentioned instead?"*

### Core jobs for the customer
1. **See** their visibility across AI engines for the questions their customers ask, by location.
2. **Understand** why competitors appear and they don't: citations, reviews, listings, website clarity, structured data.
3. **Fix** it with concrete, prioritised actions. The existing website analysis, technical checks and rewrite tester become part of this "fix" layer.
4. **Track** progress weekly and get alerts when visibility changes.

### Target customers
- **Primary:** local service businesses with 1–10 locations (trades, health, legal, hospitality).
- **Secondary:** agencies managing many local clients, an evolution of the Legion plan.

### What stays from AriClear 1.x
- Website clarity and AI-readability analysis, as a "website" signal.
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
