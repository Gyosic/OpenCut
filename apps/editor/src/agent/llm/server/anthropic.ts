import Anthropic from "@anthropic-ai/sdk";
import type {
	AgentMessage,
	AgentToolSpec,
	ModelStopReason,
	ModelTurn,
} from "../types";
import type { AnthropicSettings } from "./config";
import { ProviderError } from "./errors";

/** Models that accept the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set([
	"claude-fable-5-2",
	"claude-fable-5-1",
	"claude-opus-5-5",
	"claude-opus-5",
	"claude-sonnet-5-5",
]);
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const MAX_JSON_RETRIES = 2;

export function toAnthropicMessages({
	messages,
}: {
	messages: AgentMessage[];
}): Anthropic.Beta.BetaMessageParam[] {
	return messages.map((message): Anthropic.Beta.BetaMessageParam => {
		switch (message.role) {
			case "user":
				return { role: "user", content: message.text };
			case "assistant": {
				// Replay Anthropic's own content verbatim: thinking and fallback
				// blocks must come back unchanged.
				if (message.native?.provider === "anthropic") {
					return {
						role: "assistant",
						content: message.native
							.content as Anthropic.Beta.BetaContentBlockParam[],
					};
				}
				const content: Anthropic.Beta.BetaContentBlockParam[] = [];
				if (message.text) content.push({ type: "text", text: message.text });
				for (const call of message.toolCalls) {
					content.push({
						type: "tool_use",
						id: call.id,
						name: call.name,
						input: call.input as Record<string, unknown>,
					});
				}
				return { role: "assistant", content };
			}
			default:
				// tool_results: all results of one assistant turn go back in a single user message.
				return {
					role: "user",
					content: message.results.map((result) => ({
						type: "tool_result" as const,
						tool_use_id: result.toolCallId,
						content: result.images?.length
							? [
									{ type: "text" as const, text: result.content },
									...result.images.map((image) => ({
										type: "image" as const,
										source: {
											type: "base64" as const,
											media_type: image.mimeType,
											data: image.data,
										},
									})),
								]
							: result.content,
						is_error: result.isError,
					})),
				};
		}
	});
}

function toAnthropicTools({
	tools,
}: {
	tools: AgentToolSpec[];
}): Anthropic.Beta.BetaTool[] {
	return tools.map((tool) => ({
		name: tool.name,
		description: tool.description,
		input_schema: tool.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
		// Streamed request: inputs arrive unvalidated, so the browser runner
		// validates every call against the zod schema before executing it.
		eager_input_streaming: true,
	}));
}

function mapStopReason({
	stopReason,
}: {
	stopReason: string | null;
}): ModelStopReason {
	switch (stopReason) {
		case "end_turn":
		case "stop_sequence":
			return "end_turn";
		case "tool_use":
			return "tool_use";
		case "max_tokens":
			return "max_tokens";
		case "refusal":
			return "refusal";
		default:
			return "other";
	}
}

export async function runAnthropicTurn({
	settings,
	system,
	messages,
	tools,
	signal,
	baseURL,
}: {
	settings: AnthropicSettings;
	system: string;
	messages: AgentMessage[];
	tools: AgentToolSpec[];
	signal?: AbortSignal;
	/** Test hook; production uses the SDK default endpoint. */
	baseURL?: string;
}): Promise<ModelTurn> {
	const client = new Anthropic({
		apiKey: settings.apiKey,
		...(baseURL ? { baseURL, maxRetries: 0 } : {}),
	});
	const useFallbacks = FALLBACK_MODELS.has(settings.model);

	let message: Anthropic.Beta.BetaMessage | undefined;
	let jsonRetries = 0;
	try {
		while (!message) {
			const stream = client.beta.messages.stream(
				{
					model: settings.model,
					max_tokens: 64000,
					system,
					tools: toAnthropicTools({ tools }),
					messages: toAnthropicMessages({ messages }),
					// System prompt and tool list are stable, so the prefix caches.
					cache_control: { type: "ephemeral" },
					output_config: { effort: settings.effort },
					...(useFallbacks
						? { betas: [FALLBACK_BETA], fallbacks: "default" as const }
						: {}),
				},
				{ signal },
			);
			try {
				message = await stream.finalMessage();
			} catch (error) {
				// Only an unparseable streamed tool input or a dropped connection
				// is retried; typed API errors propagate.
				if (error instanceof Anthropic.APIError || signal?.aborted) throw error;
				if (jsonRetries++ >= MAX_JSON_RETRIES) throw error;
			}
		}
	} catch (error) {
		throw toProviderError({ error });
	}

	let text = "";
	const toolCalls: ModelTurn["toolCalls"] = [];
	for (const block of message.content) {
		if (block.type === "text") {
			text += block.text;
		} else if (block.type === "tool_use") {
			toolCalls.push({ id: block.id, name: block.name, input: block.input });
		}
	}

	return {
		provider: "anthropic",
		model: message.model,
		text,
		toolCalls,
		stopReason: mapStopReason({ stopReason: message.stop_reason }),
		native: { provider: "anthropic", content: message.content },
		usage: {
			inputTokens: message.usage.input_tokens,
			outputTokens: message.usage.output_tokens,
		},
	};
}

function toProviderError({ error }: { error: unknown }): ProviderError {
	if (error instanceof Anthropic.AuthenticationError) {
		return new ProviderError({
			code: "AUTH",
			message: "Anthropic rejected the API key (check ANTHROPIC_API_KEY)",
			status: 502,
		});
	}
	if (error instanceof Anthropic.RateLimitError) {
		return new ProviderError({
			code: "RATE_LIMITED",
			message: "Anthropic rate limit reached; try again shortly",
			status: 429,
		});
	}
	if (error instanceof Anthropic.BadRequestError) {
		return new ProviderError({
			code: "BAD_REQUEST",
			message: `Anthropic rejected the request: ${error.message}`,
			status: 502,
		});
	}
	if (error instanceof Anthropic.APIError) {
		return new ProviderError({
			code: "PROVIDER_ERROR",
			message: `Anthropic API error${error.status ? ` ${error.status}` : ""}: ${error.message}`,
			status: 502,
		});
	}
	return new ProviderError({
		code: "PROVIDER_ERROR",
		message: error instanceof Error ? error.message : "Unknown provider error",
		status: 502,
	});
}
