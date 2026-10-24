// The HTML -> text extractor (lib/analysis/extractPage): what the reviewer
// reads and what quotes are verified against.
import { describe, expect, it } from 'vitest';
import { extractPageContent, pageAsText } from '@/lib/analysis/extractPage';

const html = `<html><head><title>AriClear</title></head><body><main>
	<h1>See how clearly visitors and AI understand your website</h1>
	<p>${'AriClear scores your homepage for human and AI understanding. '.repeat(6)}</p>
	<div data-nosnippet=""><p>Primary CTA is visually weak compared to other links.</p></div>
	<div aria-hidden="true"><p>Decorative duplicate</p></div>
	<p hidden>Hidden copy</p>
</main></body></html>`;

describe('extractPageContent', () => {
	const text = pageAsText(extractPageContent(html));

	it('skips sample content marked data-nosnippet, so it can never be quoted as evidence (BUG-022)', () => {
		expect(text).not.toContain('Primary CTA is visually weak');
	});

	it('still skips hidden and aria-hidden content and keeps visible text', () => {
		expect(text).not.toContain('Decorative duplicate');
		expect(text).not.toContain('Hidden copy');
		expect(text).toContain('See how clearly visitors and AI understand your website');
		expect(text).toContain('AriClear scores your homepage');
	});
});
