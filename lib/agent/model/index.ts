// lib/agent/model/index.ts
// SERVER ONLY. Picks the model adapter for Ari Agent. One provider today
// (Claude); AGENT_PROVIDER is read so a second adapter can be added without
// changing callers.

import { anthropicAgentModel } from './anthropic';
import type { AgentModel } from './types';

export function getAgentModel(): AgentModel {
	const provider = (process.env.AGENT_PROVIDER || 'anthropic').toLowerCase();
	switch (provider) {
		case 'anthropic':
		default:
			return anthropicAgentModel();
	}
}

export * from './types';
