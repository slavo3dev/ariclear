// Ari's shared Markdown renderer (app/components/agent/Markdown.tsx) and the
// responsive, version-aware cards (app/agent/components/Cards.tsx).
// Rendered to static HTML in node: no browser, no network.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '@/app/components/agent/Markdown';
import { hasOpenFence, prepareMarkdown } from '@/app/components/agent/markdownText';
import { CardView, SCORE_GRID, versionsDiffer } from '@/app/agent/components/Cards';
import type { AgentCard } from '@/lib/agent/types';

const md = (text: string, streaming = false) => renderToStaticMarkup(createElement(Markdown, { text, streaming }));
const card = (c: AgentCard) => renderToStaticMarkup(createElement(CardView, { card: c }));
const SCAN = '11111111-1111-4111-8111-111111111111';

describe('Markdown: GFM and formatting', () => {
	it('renders a table inside its own scroll container', () => {
		const html = md('| Site | Human |\n|---|---:|\n| a.com | 70 |\n| b.com | 64 |');
		expect(html).toContain('<table');
		expect(html).toContain('<th');
		expect(html).toMatch(/<td[^>]*>a\.com<\/td>/);
		expect(html).toMatch(/<div[^>]*role="region"[^>]*overflow-x-auto[^>]*><table/);
		expect(html).not.toContain('|---');
	});

	it('renders headings, lists, emphasis, blockquotes and code', () => {
		const html = md(
			'## Next steps\n\n1. **Fix** the *headline*\n2. Add `JSON-LD`\n\n- one\n- two\n\n> quoted copy\n\n```\nconst a = 1;\n```',
		);
		expect(html).toMatch(/<h3[^>]*>Next steps<\/h3>/);
		expect(html).toContain('<ol');
		expect(html).toContain('<ul');
		expect(html).toMatch(/<strong[^>]*>Fix<\/strong>/);
		expect(html).toMatch(/<em[^>]*>headline<\/em>/);
		expect(html).toMatch(/<code[^>]*>JSON-LD<\/code>/);
		expect(html).toContain('<blockquote');
		expect(html).toMatch(/<pre[^>]*overflow-x-auto[^>]*><code[^>]*>const a = 1;/);
	});

	it('wraps long words instead of widening the panel', () => {
		const html = md('x'.repeat(400));
		expect(html).toContain('[overflow-wrap:anywhere]');
	});
});

describe('Markdown: safety', () => {
	it('never renders raw HTML', () => {
		const html = md('Hello <script>alert(1)</script> <img src=x onerror=alert(1)> <b>bold</b> <iframe src="https://evil.example"></iframe>');
		expect(html).not.toMatch(/<script|<img|<iframe|onerror|<b>/i);
		expect(html).toContain('Hello');
	});

	it('drops images (no external requests from quoted text)', () => {
		expect(md('![pixel](https://tracker.example/p.gif)')).not.toContain('<img');
	});

	it('links only to AriClear pages; other targets become plain words', () => {
		const html = md(
			`[report](/scan/${SCAN}) [x](javascript:alert(1)) [y](https://evil.example) [z](//evil.example) [d](data:text/html,hi) [h](/history)`,
		);
		expect(html).toContain(`href="/scan/${SCAN}"`);
		expect(html).toContain('href="/history"');
		expect(html).not.toMatch(/javascript:|evil\.example|data:text/);
		expect((html.match(/<a /g) ?? []).length).toBe(2);
		for (const word of ['>x<', '>y<', '>z<', '>d<']) expect(html).toContain(word);
	});

	it('does not autolink bare external URLs', () => {
		const html = md('See https://evil.example/page for more');
		expect(html).not.toContain('<a ');
		expect(html).toContain('https://evil.example/page');
	});

	it('does not render task-list checkboxes', () => {
		expect(md('- [x] done\n- [ ] todo')).not.toContain('<input');
	});
});

describe('Markdown: streaming', () => {
	it('closes an unterminated code fence while streaming only', () => {
		const partial = 'Try this:\n```\nconst a = 1;';
		expect(hasOpenFence(partial)).toBe(true);
		expect(prepareMarkdown(partial, true).endsWith('```')).toBe(true);
		expect(prepareMarkdown(partial, false)).toBe(partial);
		const html = md(partial, true);
		expect(html).toMatch(/<pre[^>]*><code[^>]*>const a = 1;/);
	});

	it('closes dangling bold and inline code on the last line', () => {
		expect(prepareMarkdown('The **main iss', true)).toBe('The **main iss**');
		expect(prepareMarkdown('Add `JSON-L', true)).toBe('Add `JSON-L`');
		expect(prepareMarkdown('Done. **', true)).toBe('Done. ');
		expect(prepareMarkdown('`a**b` and **c', true)).toBe('`a**b` and **c**');
		expect(md('The **main iss', true)).toMatch(/<strong[^>]*>main iss<\/strong>/);
	});

	it('shows only the text of a link that is still arriving', () => {
		expect(prepareMarkdown('Open [your report](/scan/1111', true)).toBe('Open your report');
		expect(prepareMarkdown('Open [your rep', true)).toBe('Open your rep');
	});

	it('renders a half-written table without breaking (header only, then partial rows)', () => {
		const steps = ['| Site | Human', '| Site | Human |\n|---|', '| Site | Human |\n|---|---|\n| a.com | 7'];
		for (const s of steps) expect(() => md(s, true)).not.toThrow();
		expect(md(steps[2], true)).toContain('<table');
	});

	it('leaves CRLF and finished text intact', () => {
		expect(prepareMarkdown('a\r\nb', false)).toBe('a\nb');
	});
});

describe('Cards: responsive score layout', () => {
	const summary: AgentCard = {
		kind: 'scan_summary',
		scanId: SCAN,
		url: 'https://a.com/',
		domain: 'a.com',
		createdAt: '2026-12-05T10:00:00Z',
		overall: 70,
		human: 68,
		ai: 75,
		technical: 90,
		scoringVersion: 2,
	};

	it('lays out by container width with full labels', () => {
		const html = card(summary);
		expect(html).toContain('@container');
		for (const cls of SCORE_GRID.split(' ')) expect(html).toContain(cls);
		expect(html).toContain('grid-cols-1');
		expect(html).toContain('@3xs:grid-cols-2');
		expect(html).toContain('@lg:grid-cols-4');
		expect(html).toContain('>Human Understanding<');
		expect(html).toContain('>AI Understanding<');
		expect(html).not.toContain('truncate');
		expect(html).not.toContain('Legacy scoring');
	});

	it('tags a legacy (v1) scan', () => {
		expect(card({ ...summary, scoringVersion: 1 })).toContain('Legacy scoring (v1)');
		// Unknown version (card saved before versions existed): no tag, no guess.
		const { scoringVersion: _omit, ...old } = summary as Extract<AgentCard, { kind: 'scan_summary' }>;
		void _omit;
		expect(card(old as AgentCard)).not.toContain('Legacy scoring');
	});
});

describe('Cards: scoring versions', () => {
	it('history card notes mixed versions and shows no change figure', () => {
		const html = card({
			kind: 'scan_history',
			domain: 'a.com',
			scans: [
				{ scanId: SCAN, domain: 'a.com', createdAt: '2026-12-05T10:00:00Z', overall: 70, human: 68, ai: 75, scoringVersion: 2 },
				{
					scanId: '22222222-2222-4222-8222-222222222222',
					domain: 'a.com',
					createdAt: '2026-12-02T10:00:00Z',
					overall: 61,
					human: 58,
					ai: 64,
					scoringVersion: 1,
				},
			],
		});
		expect(html).toContain('not directly comparable');
		expect(html).toContain('Legacy scoring (v1)');
		expect(html).not.toMatch(/[+−-]\s?9\b|\+\d+/);
	});

	it('versionsDiffer ignores unknown versions', () => {
		expect(versionsDiffer([2, undefined, 2])).toBe(false);
		expect(versionsDiffer([1, 2])).toBe(true);
		expect(versionsDiffer([null, 1])).toBe(false);
	});

	const portfolio = (mixedVersions: boolean): AgentCard => ({
		kind: 'portfolio',
		mixedVersions,
		sites: [
			{
				domain: 'b.com',
				scanId: SCAN,
				createdAt: '2026-12-05T10:00:00Z',
				scoringVersion: 2,
				human: 68,
				ai: 75,
				technical: 90,
				overall: 72,
				openIssues: 3,
			},
			{
				domain: 'a.com',
				scanId: '22222222-2222-4222-8222-222222222222',
				createdAt: '2026-12-02T10:00:00Z',
				scoringVersion: 1,
				human: 80,
				ai: 81,
				technical: null,
				overall: 81,
				openIssues: null,
			},
			{
				domain: 'new.example',
				scanId: null,
				createdAt: null,
				scoringVersion: null,
				human: null,
				ai: null,
				technical: null,
				overall: null,
				openIssues: null,
			},
		],
	});

	it('portfolio: keeps server order, notes mixed versions, no ranking or average', () => {
		const html = card(portfolio(true));
		expect(html).toContain('not directly comparable');
		expect(html).toContain('Rescan sites marked');
		expect(html.indexOf('b.com')).toBeLessThan(html.indexOf('a.com'));
		// "Average" is allowed only as a score band badge (lib/score), never a computed average.
		expect(html.replace(/>Average</g, '><')).not.toMatch(/rank|average|#1|best|worst/i);
		expect(html).toContain('3 open issues');
		expect(html).toContain('Not scanned yet');
		// Report links only for sites with a scan.
		expect((html.match(/Open report/g) ?? []).length).toBe(2);
		expect(html).toContain(`href="/scan/${SCAN}"`);
		expect(html).not.toContain('truncate');
	});

	it('portfolio: no mixed-version note when versions match', () => {
		expect(card(portfolio(false))).not.toContain('not directly comparable');
	});
});
