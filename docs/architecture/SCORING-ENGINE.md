# Scoring engine (rubric scoring v2)

Status: **implemented in Phase 02.2** (2026-12-05). Code: `lib/scoring/`, `lib/analysis/`.
Migration `20261205000000_scoring_v2_and_agent_turns.sql` stores the version and the breakdown. It is **NOT APPLIED** until the owner runs it. Until then, v2 scans still save, but without the breakdown columns. See "Storage" below.

## 1. What changed and why

Scoring v1 asked the model for a 0–100 number. The prompt also anchored it ("most sites score 25–60; be strict"). The problems:

- the numbers were not explainable;
- they drifted between runs;
- they clustered in the anchored range whatever the page quality was.

The model also reported things it never inspected. For example, it said "no schema markup" without seeing JSON-LD.

Scoring v2:

- **The model rates; code scores.** The model rates eight criteria from 0 to 4 and must quote the page to support each rating. Code turns ratings into points and adds them up.
- **What can be measured is measured.** Four AI Understanding criteria come from the fetched HTML, robots.txt, the sitemap and llms.txt, with no model involved.
- **Evidence is verified.** Every quote is checked against the page text. Unverified quotes are dropped, and so are claims about things that were not inspected.
- **No anchoring.** The prompt says: "There is no expected score range." The same was removed from the demo scan and rewrite-test prompts.
- **Versioned.** Every scan stores `scoring_version`. A v1 score and a v2 score are never compared (history, trend, digest, rescan e-mail and agent).

## 2. Pillars and criteria

Each pillar is worth 100 points. **Overall** = mean of the two pillars (`lib/score.ts` `overallScore`). **Technical readiness** is a separate, check-based score. It is not part of overall.

### Human Understanding (all assessed by the model, with evidence)

| Criterion | Points |
|---|---|
| Business clarity | 25 |
| Value proposition | 20 |
| Audience clarity | 15 |
| Trust and credibility | 15 |
| Calls to action | 15 |
| Content consistency | 10 |

### AI Understanding

| Criterion | Points | Method |
|---|---|---|
| Business and service identification | 25 | model, with evidence |
| Information completeness and consistency | 15 | model, with evidence |
| Content accessibility | 15 | measured: text in raw HTML 6, not noindexed 4, AI answer bots allowed in robots.txt 5 |
| Semantic structure | 15 | measured: one H1 4, ≥2 H2 3, descriptive title 3, meta description 3, `lang` 2 |
| Structured data | 20 | measured: JSON-LD present 6, business type declared 8, address/phone/hours 3, all JSON-LD valid 3 |
| Technical discoverability | 10 | measured: sitemap 3, canonical 2, HTTPS 2, link-preview tags 2, llms.txt 1 |

The rubric is defined in `lib/scoring/rubric.ts` (`RUBRIC`). The prompt shows the model only the model criteria with their 0–4 level descriptions (`rubricForPrompt()`).

## 3. Maths (all in `lib/scoring/rubric.ts`)

- **Model criterion:** `points × rating / 4`.
  - Per reviewer, a rating of 3 or 4 with **no verified quote is capped at 2**, and the criterion note says so.
  - With two reviewers (Claude cross-check), the points use the mean of the capped ratings. Claude merges only the wording; it does not pick scores.
- **Measured criterion:** the sum of the sub-points.
  - If a fact **could not be checked**, it neither costs nor earns points. Example: robots.txt timed out, status `unknown`. The criterion is scaled to the known sub-points, and the note says "could not check".
  - Unknown is never reported as missing.
- **Pillar score** = rounded sum of earned points. Overall = `overallScore(human, ai)`.
- **Technical readiness** = impact-weighted share of passed checks (`technicalScore`). Checks with status `unknown` are excluded and shown as "Could not check".

## 4. Evidence pipeline

```
fetchPageResult(url)                     one fetch via safeFetch (SSRF guard)
  └─ gatherSiteEvidence(html, urls)      lib/analysis/siteEvidence.ts
       title, meta, robots meta, canonical, lang, viewport, H1/H2, Open Graph,
       JSON-LD (types, business type, address/phone/hours, parse errors),
       raw text size, image alt, tel/mailto, nav links,
       robots.txt (answer and training bots, sitemaps), sitemap, llms.txt
       Side fetches that fail become 'unknown', never 'missing'.
  ├─ technicalReportFromEvidence()       same evidence → technical checks
  └─ modelAssessment(page)               GPT (strict json_schema), plus Claude cross-check when on
        prompt = verifiedFacts(evidence) + fenced page text (UNTRUSTED_RULE)
  └─ buildAnalysis()                     lib/analysis/scanRow.ts
        verifyRatings → quotes checked with quoteOnPage()  (lib/analysis/evidenceCheck.ts)
        sanitizeAssessment:
          - issues restricted to MODEL_CATEGORIES (semantic only);
            technical/structured-data issues come only from checks
          - a finding whose quote is not on the page → quote removed, confidence 'inferred'
          - "missing X" claims dropped when the page text was truncated
          - "missing keywords" that are on the page are removed
        scorePage() → breakdown + scores
        issues from checks (id `check-<id>`) + model issues (id `m-<category>-<hash>`)
        sorted with comparePriority (severity → impact → effort), max 15
```

Counts of removed items are stored in `analysis.review.removed` and appear in the eval output.

**Review window:** the first 12,000 characters of page text (`REVIEW_CHARS`). When the text is longer, the report says so and no absence claim is made.

## 5. Issue taxonomy (`lib/analysis/taxonomy.ts`)

Every v2 issue has:

- a stable `id`;
- a `pillar` (`human_understanding` | `ai_understanding`);
- a `category` (one of 14);
- a `severity` (critical/high/medium/low);
- `impact` and `effort`;
- `evidence {quote, sourceUrl, element, confidence, verified}`;
- `source` (`model` | `check`).

Confidence:

- `confirmed`: a verified quote, or a measured check;
- `inferred`: model judgement without a verified quote;
- `unknown`: could not be checked.

Model categories: business_clarity, messaging_positioning, value_proposition, content_consistency, trust_credibility, conversion_cta, pricing_clarity, user_experience, business_information.

Check categories: accessibility, technical_seo, ai_crawler_access, structured_data, performance (reserved; not measured yet).

## 6. Storage and backward compatibility

- New columns: `scans.scoring_version int` and `scans.analysis jsonb`. `analysis` holds `{version, breakdown, technical {score, checks}, review}`.
- The existing columns (`human_score`, `ai_score`, `overall_score`, `issues`, `checklist`, …) are still written. Old readers keep working.
- `record_scan` uses `jsonb_populate_record` with an explicit column list. **Before the migration**, the extra keys are ignored: v2 scans save their scores and categorised issues, but the breakdown is lost.
- `scoringVersionOf(row)` resolves the version in this order: the column, then `analysis.version`, then categorised issues → 2, otherwise 1.
- **Legacy (v1) scans** are shown as they were. There is no breakdown ("Detailed breakdown unavailable…"), no category, no severity and no evidence; nothing is guessed. The agent returns `breakdownNote` instead of inventing one.
- **Comparisons:**
  - `scoresComparable(a, b)` is true only for the same version;
  - history/trend, the dashboard delta, the rescan digest and the agent's `compare_scans` do not show a change across versions; they say "not directly comparable".

## 7. Canonical report model

`lib/report/canonical.ts` `canonicalFromScanRow(row)` is the single source for:

- the scan page (`ScanResultsClient`, `ScoreBreakdown`, `IssuesChecklist`, `TechnicalChecks`);
- the PDF (`lib/report/pdf.ts`);
- the agent services (`lib/agent/services/scans.ts`);
- history.

It always sets `visibility: {measured: false}`. AI Visibility (whether AI assistants mention or cite a site) is **not measured**, and no number is shown for it.

## 8. Evaluation (`pnpm eval`, `scripts/eval/run.ts`)

`pnpm eval -- --set=fixtures --n=3` runs the six labelled fixtures in `tests/fixtures/sites/` (two strong, two average, two weak; local service, SaaS, bakery, consultancy, agency, salon). Side files (robots, sitemap, llms) are served from the fixture, so there is no network apart from the model.

The eval reports:

- repeatability: SD and range per site;
- accuracy: tier hits against `labels.json`;
- discrimination: ordered high > mid > low pairs, and the high–low gap;
- counts of the evidence rules.

Result on 2026-12-05 (gpt-4o-mini, 3 runs each; `scripts/eval/results/2026-12-05T17-13-05-819Z-fixtures.json`):

| Metric | Human | AI |
|---|---|---|
| Mean SD across runs | 1.4 | 0.6 |
| Max range across runs | 6 | ≤ 6 |
| Ordered pairs (high > mid > low) | 100% | 100% |
| High / mid / low means | 91.5 / 63.9 / 16.4 | 97 / 80 / 36 |
| Tier accuracy (both pillars) | 10 / 12 = 83.3% | |

Misses: average-bakery AI 54 (labelled low) and average-consultancy AI 80 (labelled mid). These may be labelling disagreements. The rubric was **not** tuned to the fixtures. The labels were written by the developer, not by independent raters (open item).

Live regression site `https://ariclear.com/`, 3 runs: Human 65, AI 87, overall 76, technical 100, identical across runs. JSON-LD was detected (Organization, WebSite, SoftwareApplication, Offer).

## 9. Limits (honest list)

- Ratings are still model judgements. Evidence verification limits invention, but it does not make judgement objective.
- Only the submitted URL is inspected (one page plus robots.txt, sitemap and llms.txt). Nothing about other pages is claimed.
- Performance (Core Web Vitals) is not measured.
- AI Visibility is not measured.
- The fixture labels need independent raters before accuracy numbers carry weight.
