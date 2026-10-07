// lib/agent/model/types.ts
// The interface every model provider adapter implements. The orchestrator
// only talks to this interface, so another provider (OpenAI, Gemini, ...) can
// be added as one more adapter without touching tools, services or the UI.
//
// Messages are kept in the provider's own format ("native") because some
// providers require their own blocks back unchanged (Claude's thinking and
// tool blocks). The adapter converts stored messages of another provider to
// plain text (historyFrom).

/** One message in the provider's own format. Opaque outside the adapter. */
export type NativeMessage = { role: 'user' | 'assistant'; content: unknown };

/** A saved message as loaded from agent_messages. */
export type StoredMessage = {
	role: 'user' | 'assistant';
	provider: string;
	content: unknown;
	/** Plain text of the message, for replay to a different provider. */
	text: string;
};

export type ModelToolSpec = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
};

export type ModelToolCall = { id: string; name: string; input: unknown };

export type ModelStop = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export type ModelTurn = {
	/** The assistant message to append to the history and save. */
	assistant: NativeMessage;
	toolCalls: ModelToolCall[];
	stop: ModelStop;
	/** The model that actually answered (it can differ after a fallback). */
	model: string;
	usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
};

export interface AgentModel {
	readonly provider: string;
	readonly model: string;
	/** Is the provider configured (API key present)? */
	available(): boolean;
	/** Name (never the value) of the env var that configures it, for logs. */
	readonly configKey?: string;
	/** Run one model call, streaming text through onText. */
	runTurn(args: {
		system: string;
		history: NativeMessage[];
		tools: ModelToolSpec[];
		/** No more tool calls allowed: the model must answer now. */
		finalStep: boolean;
		onText: (delta: string) => void;
		signal?: AbortSignal;
	}): Promise<ModelTurn>;
	/** A user message with the given text blocks (context first, then the question). */
	userMessage(texts: string[]): NativeMessage;
	/** The message that returns tool results to the model. */
	toolResultsMessage(results: Array<{ id: string; content: string; isError: boolean }>): NativeMessage;
	/** Saved messages as this provider's history. */
	historyFrom(stored: StoredMessage[]): NativeMessage[];
}

/** A model failure with a message that is safe to show the user. */
export class AgentModelError extends Error {
	readonly code: string;
	constructor(message: string, code: string) {
		super(message);
		this.name = 'AgentModelError';
		this.code = code;
	}
}
