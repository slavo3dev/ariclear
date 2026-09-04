// vitest.config.ts
// Unit and route-handler tests (tests/**). Path aliases mirror tsconfig.json.
// No test touches the network or a real database: external services are
// mocked, and rate limits use the in-memory backend (tests/setup.ts).

import path from 'node:path';
import { defineConfig } from 'vitest/config';

const root = __dirname;

export default defineConfig({
	resolve: {
		alias: [
			{ find: /^@ariclear\/components$/, replacement: path.join(root, 'app/components') },
			{ find: /^@ariclear\/components\/(.*)$/, replacement: path.join(root, 'app/components/$1') },
			{ find: /^@ariclear\/lib$/, replacement: path.join(root, 'lib') },
			{ find: /^@ariclear\/lib\/(.*)$/, replacement: path.join(root, 'lib/$1') },
			{ find: /^@\/(.*)$/, replacement: path.join(root, '$1') },
		],
	},
	test: {
		environment: 'node',
		include: ['tests/**/*.test.ts'],
		setupFiles: ['tests/setup.ts'],
		restoreMocks: true,
		clearMocks: true,
	},
});
