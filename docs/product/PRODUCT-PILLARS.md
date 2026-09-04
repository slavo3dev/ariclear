# Product pillars

AriClear has three independent pillars. Each answers a different question, and none replaces another. Local businesses are the primary market, but the general website analysis stays available to any website.

Status labels:
- **IMPLEMENTED:** in the product today.
- **PLANNED:** on the roadmap, not built.
- **EXPERIMENTAL:** built, labelled beta.

## 1. Human Understanding (IMPLEMENTED, core)

**Question:** does a potential customer understand the business, its services, its value proposition and its call to action?

**Today:**
- **Scores and readings:**
  - the human clarity score (0–100);
  - first impression ("what it seems like");
  - value proposition as understood;
  - likely audience;
  - points of confusion.
- **Fixes:** top issues with fixes and a checklist; suggested headline, subheadline and call to action; the rewrite tester\*.
- **Where it appears:** the scan report and history.
- **Where it comes from:** a full scan (`/api/analyze`). The page is fetched safely, extracted, and assessed by GPT (Legion: GPT and Claude Opus, merged).

**Next (PLANNED):**
- trust signals (reviews, guarantees, credentials) as a named finding;
- per-section clarity;
- scoring accuracy work (an eval with labelled sites; see the roadmap).

\* paid feature.

## 2. AI Understanding (IMPLEMENTED, core)

**Question:** can AI systems access, read and correctly understand the business: what it offers, where, for whom?

**Today:**
- **Scores:**
  - the AI-SEO score (0–100), a model's assessment of how readable and classifiable the page text is;
  - the technical score (15 deterministic checks: AI crawler rules in robots.txt, llms.txt, JSON-LD, title, meta, H1, Open Graph).
- **Readings:** how an AI summarises the site, how an indexer reads it, missing keywords, structured-data suggestions.
- **Live technical checks**\* on the report.

**Limits, stated plainly:** no AI search engine is queried. This pillar measures whether the site *can* be understood, not whether AI engines *do* mention it. That is pillar 3.

**Next (PLANNED):**
- `LocalBusiness` schema validation (address, geo, opening hours, phone);
- NAP consistency;
- location pages.

## 3. AI Visibility (PLANNED, new capability)

**Question:** when people ask web-grounded AI search engines (ChatGPT search, Perplexity, Gemini, Google AI Overviews, Claude with web search) for a business like this, is it discovered, mentioned, cited and recommended, and who appears instead?

**Status:** not built. Nothing in the product shows a visibility number, and Ari Agent is instructed never to estimate one. The design is in [TARGET-ARCHITECTURE.md](../architecture/TARGET-ARCHITECTURE.md) (PROPOSED):
- prompt sets per business and location;
- engine adapters;
- answers stored with their sources;
- mention, citation and share-of-voice metrics over time.

## How the pillars meet the user

- **The dashboard and reports** (IMPLEMENTED) show each pillar in its own section.
- **Ari Agent** (EXPERIMENTAL, beta) explains Human and AI Understanding findings from saved scans, compares scans, prioritises fixes and helps rewrite copy. It will read AI Visibility results when that pillar exists. See [ARI-AGENT.md](ARI-AGENT.md).
