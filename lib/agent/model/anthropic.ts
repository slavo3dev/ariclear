// lib/agent/model/anthropic.ts
// SERVER ONLY. The Claude adapter for Ari Agent (Messages API, streamed,
// manual tool loop in lib/agent/orchestrator).
//
// Choices:
//   * Model: ANTHROPIC_AGENT_MODEL, default Claude Opus 5.5 (owner decision,
//     Phase 02). Thinking is adaptive (always on for this model); depth is set
//     with effort 'medium'.
//   * Server-side refusal fallback is on (fallbacks: 'default'): if the model
//     declines, the API retries on a fallback model inside the same call.
//   * Prompt caching (top-level cache_control): the system prompt, tools and
//     the earlier conversation are re-read from cache on every turn.
//   * The history is append-only: assistant content (thinking, text, tool and
//     fallback blocks) is saved and replayed exactly as returned.
//   * eager_input_streaming on every tool; inputs are validated by
//     lib/agent/executor before any tool runs.
//   * Timeout and output cap from lib/ai/limits; no SDK retries mid-stream
//     (text already shown to the user would repeat).

import Anthropic from '@anthropic-ai/sdk';
import { aiLimits } from '@/lib/ai/limits';
import {
	AgentModelError,
	type AgentModel,
	type ModelStop,
	type ModelToolCall,
	type NativeMessage,
	type StoredMessage,
} from './types';

export const DEFAULT_AGENT_MODEL = 'claude-opus-5-5';
const PROVIDER = 'anthropic';

let client: Anthropic | null = null;
function anthropic(): Anthropic {
	client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0 });
	return client;
}

function stopOf(reason: string | null | undefined): ModelStop {
	switch (reason) {
		case 'end_turn':
		case 'stop_sequence':
			return 'end';
		case 'tool_use':
			return 'tool_use';
		case 'max_tokens':
			return 'max_tokens';
		case 'refusal':
			return 'refusal';
		default:
			return 'other';
	}
}

function failure(err: unknown): AgentModelError {
	if (err instanceof Anthropic.RateLimitError) {
		return new AgentModelError('Ari is busy right now. Please try again in a minute.', 'provider_429');
	}
	if (err instanceof Anthropic.APIConnectionTimeoutError) {
		return new AgentModelError('Ari took too long to answer. Please try again.', 'provider_timeout');
	}
	if (err instanceof Anthropic.APIUserAbortError) {
		return new AgentModelError('Stopped.', 'provider_aborted');
	}
	if (err instanceof Anthropic.APIError) {
		return new AgentModelError('Ari could not answer right now. Please try again.', `provider_${err.status ?? 'unknown'}`);
	}
	return new AgentModelError('Ari was interrupted. Please try again.', 'provider_stream_failed');
}

export function anthropicAgentModel(model = process.env.ANTHROPIC_AGENT_MODEL || DEFAULT_AGENT_MODEL): AgentModel {
	return {
		provider: PROVIDER,
		model,

		configKey: 'ANTHROPIC_API_KEY',
		available: () => Boolean(process.env.ANTHROPIC_API_KEY),

		async runTurn({ system, history, tools, finalStep, onText, signal }) {
			const limits = aiLimits();
			let message: Anthropic.Beta.BetaMessage;
			try {
				const stream = anthropic().beta.messages.stream(
					{
						model,
						max_tokens: limits.agentMaxOutputTokens,
						system,
						messages: history as Anthropic.Beta.BetaMessageParam[],
						tools: tools.map((t) => ({
							name: t.name,
							description: t.description,
							input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
							eager_input_streaming: true,
						})),
						// On the last allowed step the model must answer in text.
						tool_choice: finalStep ? { type: 'none' } : { type: 'auto' },
						thinking: { type: 'adaptive' },
						output_config: { effort: 'medium' },
						cache_control: { type: 'ephemeral' },
						betas: ['server-side-fallback-2026-07-01'],
						fallbacks: 'default',
					},
					{ timeout: limits.agentTimeoutMs, signal },
				);
				stream.on('text', (delta) => onText(delta));
				message = await stream.finalMessage();
			} catch (err) {
				throw failure(err);
			}

			const toolCalls: ModelToolCall[] = message.content
				.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
				.map((b) => ({ id: b.id, name: b.name, input: b.input }));

			return {
				assistant: { role: 'assistant', content: message.content },
				toolCalls,
				stop: stopOf(message.stop_reason),
				model: message.model,
				usage: {
					inputTokens:
						(message.usage.input_tokens ?? 0) +
						(message.usage.cache_creation_input_tokens ?? 0) +
						(message.usage.cache_read_input_tokens ?? 0),
					outputTokens: message.usage.output_tokens ?? 0,
					cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
					cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
				},
			};
		},

		userMessage(texts) {
			return {
				role: 'user',
				content: texts.filter(Boolean).map((text) => ({ type: 'text', text })),
			};
		},

		toolResultsMessage(results) {
			return {
				role: 'user',
				content: results.map((r) => ({
					type: 'tool_result',
					tool_use_id: r.id,
					content: r.content,
					...(r.isError ? { is_error: true } : {}),
				})),
			};
		},

		historyFrom(stored: StoredMessage[]): NativeMessage[] {
			const out: NativeMessage[] = [];
			for (const m of stored) {
				if (m.provider === PROVIDER) {
					out.push({ role: m.role, content: m.content });
				} else if (m.text.trim()) {
					// Another provider's turn: keep the words, drop its blocks.
					out.push({ role: m.role, content: [{ type: 'text', text: m.text }] });
				}
			}
			return out;
		},
	};
}
