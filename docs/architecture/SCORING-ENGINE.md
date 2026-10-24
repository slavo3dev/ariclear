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
- **Criterion points** are rounded to one decimal (`round1`), e.g. 25 × 3/4 = 18.75 → 18.8.
- **Pillar score** = the sum of the criterion points, rounded to a whole number and clamped to 0–100 (`clampScore`).
- **Overall** = `overallScore(human, ai)` = the mean of the two **rounded** pillar scores, rounded half up. Example (ariclear.com, 2026-12-11): (74 + 87) / 2 = 80.5 → **81**. The report and PDF print this formula (`scoreMath` in `lib/report/canonical.ts`), so the number can be checked by hand.
- **Explanations of lost points** (since 2026-12-11; BUG-020, BUG-025):
  - measured criteria store every sub-check (`checks: {label, points, got}`, `got: null` = could not check, not counted), a `gap` ("Business details (address, phone, hours): 0 of 3") and a `fix` from `SUB_FIX`;
  - model criteria store the model's `gap` (what is missing for the next rating) and `fix` (how to earn it); the prompt requires both below a rating of 4;
  - older v2 rows: sub-checks are read back from the evidence lines (`criterionChecks`), gap and fix are derived; model criteria show their note and say that no further reason was recorded.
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
          - visual claims (size, colour, contrast, placement, "stands out"…) are dropped:
            the reviewer reads text only (isVisualClaim, lib/analysis/findingRules.ts)
        scorePage() → breakdown + scores
        issues from checks (id `check-<id>`) + model issues (id `m-<category>-<hash>`)
        + deduction issues (id `gap-<criterion>[-<sub-check>]`): every lost AI Understanding
          point not already covered by a check issue or an AI model issue (deductionIssues)
        sorted with comparePriority (severity → impact → effort), max 15
```

Counts of removed items (`unverifiedQuotes`, `absenceClaims`, `keywordsOnPage`, `visualClaims`) are part of `ScanAnalysis.review.removed` and appear in the eval output.

**Sample content is not evidence.** The extractor skips elements marked `data-nosnippet` (as well as `hidden`, `aria-hidden="true"` and inline `display:none`). Sites mark sample reports and demos this way; AriClear's own hero preview card is marked so (BUG-022: its sample finding "Primary CTA is visually weak…" was quoted as evidence about ariclear.com). The prompt also says example or demo content is never evidence.

**Review window:** the first 12,000 characters of page text (`REVIEW_CHARS`). When the text is longer, the report says so and no absence claim is made.

## 5. Issue taxonomy (`lib/analysis/taxonomy.ts`)

Every v2 issue has:

- a stable `id`;
- a `pillar` (`human_understanding` | `ai_understanding`);
- a `category` (one of 14);
- a `severity` (critical/high/medium/low);
- `impact` and `effort`;
- `evidence {quote, sourceUrl, element, confidence, verified, kind}`;
- `source` (`model` | `check`).

Confidence (changed 2026-12-11, BUG-022):

- `confirmed`: **a measured check only**;
- `inferred`: an AI judgement, **including findings whose quote was found on the page**. A verified quote proves the words are on the page, not that the model's reading of them is right;
- `unknown`: could not be checked.

Evidence kind (`EVIDENCE_KINDS`, what backs the finding):

| Kind | Meaning | Label |
|---|---|---|
| `page_text` | a quote verified on the page | Quote found on the page |
| `measurement` | a deterministic check | Measured by a check |
| `inference` | AI judgement with no verified quote | AI judgement, no quote |
| `visual` | reserved: needs a screenshot, which scans do not take; never produced | Visual judgement |

Older rows that stored a model finding as `confirmed` are read as `inferred` + `page_text` (`canonicalFromScanRow`), and model findings that make visual claims are flagged `visualClaim` with a caution in the report.

**Completion** (BUG-024): a ticked checklist item is shown as **"Marked done by you"**, never as fixed or verified. Action-plan steps are linked to issues (stored `issueId`, or matched by words, `linkStepToIssue`) and mirror the tick with the same wording.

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
- Criterion relevance does not depend on the business type (see §10). An online-only business cannot earn the "Business details (address, phone, hours)" sub-points and may be rated lower on location. The sub-check fix says so.

## 10. PROPOSED: business-type scoring (scoring v3, not built)

Raised by BUG-021 (2026-12-11): ariclear.com, a SaaS product, lost points because "location is not specified" (business identification, rated 3) and for missing address, phone and hours in JSON-LD (0 of 3). v2 is kept unchanged: changing criteria means a new `SCORING_VERSION`, and scores of different versions are never compared.

Proposed design:

1. **Business type detection** from measured facts first (JSON-LD `@type`, `tel:`/address presence, pricing/plan pages, product schema), then the model as a fallback; the user can correct it on the scan. Stored on the scan with its source.
2. **Profiles** (`lib/scoring/profiles.ts`): `local_service`, `saas`, `ecommerce`, `publisher`, `professional_service`, `other`. Each profile sets, per criterion and sub-check:
   - `applies: true | false` (a non-applicable sub-check is excluded and the criterion scaled, like "could not check" today);
   - an optional weight change, keeping each pillar at 100.
   Examples: `saas` drops address/hours and the location part of business identification but adds "pricing or plans stated" and "product category named"; `local_service` keeps location, hours and service area.
3. **Prompt**: the profile's definition of "identified" goes to the reviewer (for SaaS: product, category, audience; not a location).
4. **Reports** say which profile was used and list excluded criteria as "not applicable to <type>", never as passed.
5. **Versioning**: profiles ship as `SCORING_VERSION = 3`. History and Ari treat v2 and v3 as not comparable, as for v1 and v2.
6. **Eval**: label the fixture sites by type and check that type changes move only the criteria the profile changes.

## 11. PROPOSED: issue lifecycle (not built)

Today (since 2026-12-11) an issue has two states: `open` and `marked_done` (the user's tick). Nothing marks it verified. Proposed:

| State | Set by | Meaning |
|---|---|---|
| `open` | scan | found by the scan |
| `marked_done` | user | the user says it is fixed (today's tick) |
| `verified_resolved` | rescan | a later scan of the same URL no longer finds it (check passes, or no matching issue) |
| `reopened` | rescan | marked done, but a later scan still finds it |
| `dismissed` | user | not relevant (e.g. the address check for an online-only business), with a reason |

- Matching across scans uses stable ids: checks by `check-<id>` and `gap-<criterion>-<sub>`; model issues by category plus a similarity match. Model findings can only become `verified_resolved` when the scoring versions match.
- Storage: an `issue_events` table (scan id, issue id, state, actor, time) instead of the `checklist` jsonb, so history survives rescans. Migration NOT written yet.
- Monitoring (scheduled rescans) would set `verified_resolved` / `reopened` and email a digest.

