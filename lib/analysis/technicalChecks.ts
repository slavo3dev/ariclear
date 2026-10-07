// lib/analysis/technicalChecks.ts
// Deterministic (no LLM) technical checks for AI and search readiness.
// Same evidence -> same result, every time. Each check can carry a
// copy-paste fix.
//
// The checks read SiteEvidence (lib/analysis/siteEvidence), which a full
// scan gathers once and shares with the scoring rubric and the model prompt.
// runTechnicalChecks(url) fetches the page itself, for the live checks on
// the report page (GET /api/scans/[id]/technical) and the PDF fallback.
//
// 'unknown' means the check could not be performed (e.g. robots.txt timed
// out). It is shown as "could not check", never as missing, and does not
// count toward the score.

import { safeFetch } from '@/lib/security/safeFetch';
import type { IssueCategory } from '@/lib/analysis/taxonomy';
import {
	ANSWER_BOTS,
	gatherSiteEvidence,
	SCAN_USER_AGENT,
	type SiteEvidence,
} from '@/lib/analysis/siteEvidence';

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'unknown';
export type CheckImpact = 'high' | 'medium' | 'low';
export type CheckGroup =
	| 'Crawlability'
	| 'AI crawlers'
	| 'Structured data'
	| 'Page basics'
	| 'Accessibility'
	| 'Sharing';

export type TechnicalCheck = {
	id: string;
	group: CheckGroup;
	label: string;
	status: CheckStatus;
	impact: CheckImpact;
	detail: string;
	fix?: { label: string; language: string; code: string };
};

export type TechnicalReport = {
	url: string;
	finalUrl: string;
	score: number; // 0-100, weighted by impact, over the checks that could run
	counts: { pass: number; warn: number; fail: number; unknown: number };
	checks: TechnicalCheck[];
};

/** Issue category of each check (lib/analysis/taxonomy CHECK_CATEGORIES). */
export const CHECK_CATEGORY: Record<string, IssueCategory> = {
	'raw-html-content': 'ai_crawler_access',
	noindex: 'technical_seo',
	https: 'technical_seo',
	sitemap: 'technical_seo',
	robots: 'ai_crawler_access',
	'llms-txt': 'ai_crawler_access',
	'json-ld': 'structured_data',
	'json-ld-valid': 'structured_data',
	title: 'technical_seo',
	'meta-description': 'technical_seo',
	h1: 'technical_seo',
	h2: 'technical_seo',
	canonical: 'technical_seo',
	lang: 'accessibility',
	viewport: 'accessibility',
	'img-alt': 'accessibility',
	'open-graph': 'technical_seo',
};

// JSON string safe to embed inside <script type="application/ld+json">
const jsonEscape = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c');
// HTML attribute value (double-quoted)
const attr = (s: string) => `"${s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`;

function buildJsonLd(name: string, url: string, description: string): string {
	return `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "${url}/#organization",
      "name": ${jsonEscape(name)},
      "url": "${url}"
    },
    {
      "@type": "WebSite",
      "@id": "${url}/#website",
      "url": "${url}",
      "name": ${jsonEscape(name)},
      "description": ${jsonEscape(description || 'Add a one-sentence description of what you do and who it is for')},
      "publisher": { "@id": "${url}/#organization" }
    }
  ]
}
</script>`;
}

function buildLlmsTxt(name: string, description: string, links: { text: string; href: string }[]): string {
	const lines = [
		`# ${name}`,
		'',
		`> ${description || 'One-sentence summary: what you do and who it is for.'}`,
		'',
		'## Key pages',
	];
	for (const l of links) lines.push(`- [${l.text}](${l.href})`);
	if (!links.length) lines.push('- [Home](/): what this site is about');
	return lines.join('\n');
}

/** The checks for one page's evidence. Pure. */
export function checksFromEvidence(e: SiteEvidence): TechnicalCheck[] {
	const checks: TechnicalCheck[] = [];
	const add = (c: TechnicalCheck) => checks.push(c);
	const final = new URL(e.finalUrl);

	// ── Crawlability ──
	add({
		id: 'raw-html-content',
		group: 'Crawlability',
		label: 'Content is readable without JavaScript',
		impact: 'high',
		status: e.rawTextChars >= 600 ? 'pass' : e.rawTextChars >= 200 ? 'warn' : 'fail',
		detail:
			e.rawTextChars >= 600
				? `${e.rawTextChars} characters of text are in the raw HTML, so crawlers that do not run JavaScript can read the page.`
				: `Only ${e.rawTextChars} characters of text are in the raw HTML. Many AI crawlers do not run JavaScript, so they may see an almost empty page. Use server-side rendering or pre-rendering for key pages.`,
	});
	add({
		id: 'noindex',
		group: 'Crawlability',
		label: 'Page is not set to noindex',
		impact: 'high',
		status: e.noindex ? 'fail' : 'pass',
		detail: e.noindex
			? `The page has <meta name="robots" content="${e.metaRobots ?? ''}">, which tells search engines not to index it.`
			: 'No noindex directive in the page.',
	});
	add({
		id: 'https',
		group: 'Crawlability',
		label: 'Served over HTTPS',
		impact: 'medium',
		status: e.https ? 'pass' : 'fail',
		detail: e.https ? 'The page is served over HTTPS.' : 'The page is served over plain HTTP. Redirect to HTTPS.',
	});
	add({
		id: 'sitemap',
		group: 'Crawlability',
		label: 'Sitemap available',
		impact: 'medium',
		status: e.sitemap.status === 'yes' ? 'pass' : e.sitemap.status === 'no' ? 'warn' : 'unknown',
		detail:
			e.sitemap.status === 'yes'
				? `A sitemap was found${e.sitemap.source === 'robots' ? ' (listed in robots.txt)' : ' at /sitemap.xml'}.`
				: e.sitemap.status === 'no'
					? 'No sitemap found at /sitemap.xml or in robots.txt. Add one so crawlers discover your pages.'
					: 'Could not check for a sitemap (the request failed or timed out).',
		fix:
			e.sitemap.status === 'no'
				? { label: 'Add to robots.txt', language: 'text', code: `Sitemap: ${e.origin}/sitemap.xml` }
				: undefined,
	});

	// ── AI crawlers ──
	if (e.robots.status === 'unknown') {
		add({
			id: 'robots',
			group: 'AI crawlers',
			label: 'robots.txt does not block AI search bots',
			impact: 'high',
			status: 'unknown',
			detail: 'Could not read robots.txt (the request failed or timed out), so AI bot access was not checked.',
		});
	} else if (e.robots.status === 'no') {
		add({
			id: 'robots',
			group: 'AI crawlers',
			label: 'robots.txt does not block AI search bots',
			impact: 'high',
			status: 'pass',
			detail: 'No robots.txt found, so nothing is blocked. (Adding one is still good practice.)',
		});
	} else {
		const blocked = e.robots.blockedAnswerBots;
		const training = e.robots.blockedTrainingBots;
		add({
			id: 'robots',
			group: 'AI crawlers',
			label: 'robots.txt does not block AI search bots',
			impact: 'high',
			status: blocked.length ? 'fail' : 'pass',
			detail: blocked.length
				? `robots.txt blocks ${blocked.join(', ')}. These bots fetch pages to answer users, so blocking them keeps the site out of AI answers.${
						e.robots.allBlocked ? ' The "User-agent: *" rule disallows the whole site.' : ''
					}`
				: training.length
					? `AI answer and search bots are allowed. Training bots blocked by choice: ${training.join(', ')}.`
					: 'AI answer and search bots are allowed.',
			fix: blocked.length
				? {
						label: 'Allow AI search bots in robots.txt',
						language: 'text',
						code: ANSWER_BOTS.map((b) => `User-agent: ${b}\nAllow: /`).join('\n\n'),
					}
				: undefined,
		});
	}
	add({
		id: 'llms-txt',
		group: 'AI crawlers',
		label: 'llms.txt summary for AI assistants',
		impact: 'low',
		status: e.llmsTxt.status === 'yes' ? 'pass' : e.llmsTxt.status === 'no' ? 'warn' : 'unknown',
		detail:
			e.llmsTxt.status === 'yes'
				? 'An /llms.txt file was found.'
				: e.llmsTxt.status === 'no'
					? 'No /llms.txt. This is an emerging convention, not yet confirmed to be used by the major AI engines, so treat it as optional and low impact. It is cheap to add.'
					: 'Could not check for /llms.txt (the request failed or timed out).',
		fix:
			e.llmsTxt.status === 'no'
				? {
						label: 'Create /llms.txt',
						language: 'markdown',
						code: buildLlmsTxt(e.name, e.metaDescription, e.navLinks.slice(0, 8)),
					}
				: undefined,
	});

	// ── Structured data ──
	const types = e.jsonLd.types;
	add({
		id: 'json-ld',
		group: 'Structured data',
		label: 'Schema.org JSON-LD describes the business',
		impact: 'high',
		status: e.jsonLd.businessType ? 'pass' : types.length ? 'warn' : 'fail',
		detail: e.jsonLd.businessType
			? `Found structured data: ${types.join(', ')}.`
			: types.length
				? `Found ${types.join(', ')} but no Organization, LocalBusiness, Product or Service type that says what the business is.`
				: e.jsonLd.blocks
					? 'JSON-LD blocks were found but none could be read.'
					: 'No JSON-LD structured data found. It is the clearest way to tell machines who you are and what you offer.',
		fix: e.jsonLd.businessType
			? undefined
			: { label: 'Add to <head>', language: 'html', code: buildJsonLd(e.name, e.origin, e.metaDescription) },
	});
	if (e.jsonLd.parseErrors) {
		add({
			id: 'json-ld-valid',
			group: 'Structured data',
			label: 'JSON-LD is valid JSON',
			impact: 'medium',
			status: 'fail',
			detail: `${e.jsonLd.parseErrors} JSON-LD block${e.jsonLd.parseErrors > 1 ? 's' : ''} could not be parsed. Invalid JSON is ignored by crawlers.`,
		});
	}

	// ── Page basics ──
	const titleLen = e.title.length;
	add({
		id: 'title',
		group: 'Page basics',
		label: 'Title tag is present and descriptive',
		impact: 'high',
		status: !titleLen ? 'fail' : titleLen < 15 || titleLen > 65 ? 'warn' : 'pass',
		detail: !titleLen
			? 'No <title> found.'
			: `"${e.title}" (${titleLen} characters). ${titleLen < 15 ? 'Too short to say what you do.' : titleLen > 65 ? 'May be truncated in results (aim for 15-65).' : 'Good length.'}`,
	});
	const md = e.metaDescription;
	add({
		id: 'meta-description',
		group: 'Page basics',
		label: 'Meta description explains the offer',
		impact: 'high',
		status: !md ? 'fail' : md.length < 70 || md.length > 170 ? 'warn' : 'pass',
		detail: !md
			? 'No meta description. AI and search engines will pick random text instead.'
			: `${md.length} characters. ${md.length < 70 ? 'Too short to be specific.' : md.length > 170 ? 'Likely truncated (aim for 70-170).' : 'Good length.'}`,
		fix: md
			? undefined
			: {
					label: 'Add to <head>',
					language: 'html',
					code: '<meta name="description" content="[What you do] for [who it is for]: [main result]. Keep it 70-160 characters.">',
				},
	});
	add({
		id: 'h1',
		group: 'Page basics',
		label: 'Exactly one H1',
		impact: 'medium',
		status: e.h1s.length === 1 ? 'pass' : 'fail',
		detail:
			e.h1s.length === 1
				? `H1: "${e.h1s[0].slice(0, 100)}"`
				: e.h1s.length === 0
					? 'No H1 found. Add one headline that states what you do.'
					: `${e.h1s.length} H1 tags found. Use one H1 and H2s for sections.`,
	});
	add({
		id: 'h2',
		group: 'Page basics',
		label: 'Sections use H2 headings',
		impact: 'low',
		status: e.h2s.length >= 2 ? 'pass' : 'warn',
		detail:
			e.h2s.length >= 2
				? `${e.h2s.length} H2 headings give the page structure.`
				: 'Fewer than 2 H2 headings. Break the page into labelled sections so readers and crawlers can scan it.',
	});
	add({
		id: 'canonical',
		group: 'Page basics',
		label: 'Canonical URL set',
		impact: 'low',
		status: e.canonical ? 'pass' : 'warn',
		detail: e.canonical ? `Canonical: ${e.canonical}` : 'No canonical link. Add one to avoid duplicate-URL confusion.',
		fix: e.canonical
			? undefined
			: { label: 'Add to <head>', language: 'html', code: `<link rel="canonical" href="${final.origin}${final.pathname}">` },
	});

	// ── Accessibility (only what can be measured from the HTML) ──
	add({
		id: 'lang',
		group: 'Accessibility',
		label: 'Page language declared',
		impact: 'low',
		status: e.lang ? 'pass' : 'warn',
		detail: e.lang
			? `lang="${e.lang}"`
			: 'No lang attribute on <html>. Screen readers use it to pick the right pronunciation.',
		fix: e.lang ? undefined : { label: 'Update your <html> tag', language: 'html', code: '<html lang="en">' },
	});
	add({
		id: 'viewport',
		group: 'Accessibility',
		label: 'Mobile viewport set',
		impact: 'medium',
		status: e.viewport ? 'pass' : 'fail',
		detail: e.viewport ? 'Viewport meta tag present.' : 'No viewport meta tag; the page may render badly on phones.',
		fix: e.viewport
			? undefined
			: { label: 'Add to <head>', language: 'html', code: '<meta name="viewport" content="width=device-width, initial-scale=1">' },
	});
	if (e.images.total > 0) {
		add({
			id: 'img-alt',
			group: 'Accessibility',
			label: 'Images have alt text',
			impact: 'medium',
			status: e.images.missingAlt === 0 ? 'pass' : e.images.missingAlt / e.images.total <= 0.2 ? 'warn' : 'fail',
			detail:
				e.images.missingAlt === 0
					? `All ${e.images.total} images have an alt attribute.`
					: `${e.images.missingAlt} of ${e.images.total} images have no alt attribute, so screen readers and crawlers cannot tell what they show. Use alt="" for purely decorative images.`,
		});
	}

	// ── Sharing ──
	const ogMissing = (['title', 'description', 'image'] as const).filter((k) => !e.og[k]);
	add({
		id: 'open-graph',
		group: 'Sharing',
		label: 'Open Graph tags (link previews)',
		impact: 'medium',
		status: ogMissing.length === 0 ? 'pass' : ogMissing.length === 3 ? 'fail' : 'warn',
		detail:
			ogMissing.length === 0
				? 'og:title, og:description and og:image are set.'
				: `Missing: ${ogMissing.map((k) => 'og:' + k).join(', ')}. Links to the site will look bare when shared.`,
		fix: ogMissing.length
			? {
					label: 'Add to <head>',
					language: 'html',
					code: [
						`<meta property="og:title" content=${attr(e.title || e.name)}>`,
						`<meta property="og:description" content=${attr(e.metaDescription || 'What you do and who it is for')}>`,
						`<meta property="og:image" content="${e.origin}/og-image.png">`,
						`<meta property="og:url" content="${final.origin}${final.pathname}">`,
					].join('\n'),
				}
			: undefined,
	});

	return checks;
}

const WEIGHT: Record<CheckImpact, number> = { high: 3, medium: 2, low: 1 };
const VALUE: Record<Exclude<CheckStatus, 'unknown'>, number> = { pass: 1, warn: 0.5, fail: 0 };

/** Weighted score over the checks that could run ('unknown' excluded). */
export function technicalScore(checks: TechnicalCheck[]): number {
	const known = checks.filter((c) => c.status !== 'unknown');
	const total = known.reduce((a, c) => a + WEIGHT[c.impact], 0);
	if (total === 0) return 0;
	const got = known.reduce((a, c) => a + WEIGHT[c.impact] * VALUE[c.status as Exclude<CheckStatus, 'unknown'>], 0);
	return Math.round((got / total) * 100);
}

export function technicalReportFromEvidence(url: string, e: SiteEvidence): TechnicalReport {
	const checks = checksFromEvidence(e);
	const count = (s: CheckStatus) => checks.filter((c) => c.status === s).length;
	return {
		url,
		finalUrl: e.finalUrl,
		score: technicalScore(checks),
		counts: { pass: count('pass'), warn: count('warn'), fail: count('fail'), unknown: count('unknown') },
		checks,
	};
}

/** Fetch the page and run the checks (live checks on the report page). */
export async function runTechnicalChecks(rawUrl: string): Promise<TechnicalReport> {
	const page = await safeFetch(rawUrl, {
		timeoutMs: 10_000,
		maxBytes: 1_500_000,
		headers: { 'User-Agent': SCAN_USER_AGENT, Accept: 'text/html' },
	});
	const evidence = await gatherSiteEvidence(page.body, { requestedUrl: rawUrl, finalUrl: page.finalUrl });
	return technicalReportFromEvidence(rawUrl, evidence);
}
