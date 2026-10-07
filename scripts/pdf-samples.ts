// scripts/pdf-samples.ts
// Writes sample report PDFs from the test fixtures, for visual inspection:
//   legacy.pdf  a legacy (v1) scan shaped like the 2026-12-05 QA report
//   v2.pdf      a rubric-scored (v2) scan with breakdown, evidence and checks
//   stress.pdf  32 issues, very long titles, paragraphs and URL
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//        --import ./scripts/eval/register.mjs scripts/pdf-samples.ts [outDir]
// No network, no database, no AI calls.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { canonicalFromScanRow } from '@/lib/report/canonical';
import { buildScanPdf } from '@/lib/report/pdf';
import { legacyRow, stressRow, v2Row } from '@/tests/fixtures/reports/rows';

const outDir = process.argv[2] ?? 'pdf-samples';
mkdirSync(outDir, { recursive: true });

const now = new Date('2026-12-05T12:00:00Z');
for (const [name, row] of [
	['legacy', legacyRow],
	['v2', v2Row],
	['stress', stressRow],
] as const) {
	const { doc, pageCount } = await buildScanPdf(canonicalFromScanRow(row), { now });
	const file = path.join(outDir, `${name}.pdf`);
	writeFileSync(file, Buffer.from(doc.output('arraybuffer')));
	console.log(`${file}: ${pageCount} pages`);
}
