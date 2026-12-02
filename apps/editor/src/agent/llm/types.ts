/**
 * Provider-neutral conversation format shared by the browser runner and the
 * server-side providers. Kept free of SDK imports so it is safe in client code.
 */

export type LLMProviderId = "anthropic" | "openai-compatible";

export interface AgentToolCallRequest {
	id: string;
	name: string;
	input: unknown;
}

export interface AgentToolResultMessage {
	toolCallId: string;
	/** JSON-serialized tool result. */
	content: string;
	isError: boolean;
	/** Ephemeral transport data, rebuilt from current UI consent before each request. */
	images?: import("../frame-content").ToolImage[];
	/** Local history references only; never sent to providers. */
	sceneFrames?: { jobId: string; sceneIndexes: number[] };
}

export type AgentMessage =
	| { role: "user"; text: string }
	| {
			role: "assistant";
			text: string;
			toolCalls: AgentToolCallRequest[];
			/**
			 * The provider's raw assistant content, replayed verbatim on the next
			 * request. Anthropic thinking/fallback blocks must be passed back
			 * unchanged, so they are never rebuilt from `text`/`toolCalls`.
			 */
			native?: { provider: LLMProviderId; content: unknown };
	  }
	| { role: "tool_results"; results: AgentToolResultMessage[] };

export interface AgentToolSpec {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}

export interface ModelTurnRequest {
	messages: AgentMessage[];
	tools: AgentToolSpec[];
	/** Optional provider override; defaults to the server's configured provider. */
	provider?: LLMProviderId;
	model?: string;
}

export type ModelStopReason =
	| "end_turn"
	| "tool_use"
	| "max_tokens"
	| "refusal"
	| "other";

export interface ModelTurn {
	provider: LLMProviderId;
	model: string;
	text: string;
	toolCalls: AgentToolCallRequest[];
	stopReason: ModelStopReason;
	native?: { provider: LLMProviderId; content: unknown };
	usage?: { inputTokens?: number; outputTokens?: number };
}

export interface ProviderStatus {
	id: LLMProviderId;
	model: string;
}

export interface AgentConfigResponse {
	available: boolean;
	defaultProvider: LLMProviderId | null;
	providers: ProviderStatus[];
	/** The local Claude Code CLI can run the chat (subscription, D-018). */
	cli?: Pick<import("../cli/models").CliStatus, "available"> &
		Partial<import("../cli/models").CliStatus>;
	codex?: import("../cli/models").CliStatus;
}

export interface ModelTurnErrorBody {
	error: {
		code:
			| "NOT_CONFIGURED"
			| "BAD_REQUEST"
			| "AUTH"
			| "RATE_LIMITED"
			| "PROVIDER_ERROR"
			| "FORBIDDEN";
		message: string;
	};
}
