import type {
	AgentMessage,
	AgentToolSpec,
	ModelStopReason,
	ModelTurn,
} from "../types";
import type { OpenAICompatibleSettings } from "./config";
import { ProviderError } from "./errors";

/** Chat Completions wire shapes (subset used here). */
interface ChatToolCall {
	id: string;
	type: "function";
	function: { name: string; arguments: string };
}

type ChatMessage =
	| { role: "system" | "user"; content: string }
	| {
			role: "user";
			content: Array<
				| { type: "text"; text: string }
				| { type: "image_url"; image_url: { url: string } }
			>;
	  }
	| {
			role: "assistant";
			content: string | null;
			tool_calls?: ChatToolCall[];
	  }
	| { role: "tool"; tool_call_id: string; content: string };

interface ChatCompletionResponse {
	model?: string;
	choices?: Array<{
		finish_reason?: string | null;
		message?: {
			content?: string | null;
			refusal?: string | null;
			tool_calls?: ChatToolCall[] | null;
		};
	}>;
	usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export function toChatMessages({
	system,
	messages,
}: {
	system: string;
	messages: AgentMessage[];
}): ChatMessage[] {
	const out: ChatMessage[] = [{ role: "system", content: system }];
	for (const message of messages) {
		switch (message.role) {
			case "user":
				out.push({ role: "user", content: message.text });
				break;
			case "assistant":
				out.push({
					role: "assistant",
					content: message.text || null,
					...(message.toolCalls.length > 0
						? {
								tool_calls: message.toolCalls.map((call) => ({
									id: call.id,
									type: "function" as const,
									function: {
										name: call.name,
										arguments: JSON.stringify(call.input ?? {}),
									},
								})),
							}
						: {}),
				});
				break;
			case "tool_results":
				for (const result of message.results) {
					out.push({
						role: "tool",
						tool_call_id: result.toolCallId,
						content: result.content,
					});
				}
				// All tool results precede the user image message, preserving tool-call pairing.
				for (const result of message.results) {
					if (result.images?.length)
						out.push({
							role: "user",
							content: [
								{
									type: "text",
									text: `Representative images for tool call ${result.toolCallId}; ordered as the frames in its metadata.`,
								},
								...result.images.map((image) => ({
									type: "image_url" as const,
									image_url: {
										url: `data:${image.mimeType};base64,${image.data}`,
									},
								})),
							],
						});
				}
				break;
		}
	}
	return out;
}

function mapFinishReason({
	reason,
	hasToolCalls,
}: {
	reason: string | null | undefined;
	hasToolCalls: boolean;
}): ModelStopReason {
	if (hasToolCalls) return "tool_use";
	switch (reason) {
		case "stop":
			return "end_turn";
		case "tool_calls":
		case "function_call":
			return "tool_use";
		case "length":
			return "max_tokens";
		case "content_filter":
			return "refusal";
		default:
			return "other";
	}
}

/**
 * Tool arguments are a JSON string; an unparseable string is passed through
 * as-is so the browser-side zod validation reports it as INVALID_INPUT.
 */
function parseArguments({ raw }: { raw: string }): unknown {
	if (!raw.trim()) return {};
	try {
		return JSON.parse(raw);
	} catch {
		return { __unparseable_arguments: raw };
	}
}

export async function runOpenAICompatibleTurn({
	settings,
	system,
	messages,
	tools,
	signal,
	fetchImpl = fetch,
}: {
	settings: OpenAICompatibleSettings;
	system: string;
	messages: AgentMessage[];
	tools: AgentToolSpec[];
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
}): Promise<ModelTurn> {
	let response: Response;
	try {
		response = await fetchImpl(`${settings.baseURL}/chat/completions`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${settings.apiKey}`,
			},
			body: JSON.stringify({
				model: settings.model,
				messages: toChatMessages({ system, messages }),
				tools: tools.map((tool) => ({
					type: "function",
					function: {
						name: tool.name,
						description: tool.description,
						parameters: tool.inputSchema,
					},
				})),
				tool_choice: "auto",
			}),
			signal,
		});
	} catch (error) {
		throw new ProviderError({
			code: "PROVIDER_ERROR",
			message: `Could not reach ${settings.baseURL}: ${
				error instanceof Error ? error.message : String(error)
			}`,
			status: 502,
		});
	}

	if (!response.ok) {
		throw await toProviderError({ response });
	}

	const body = (await response.json()) as ChatCompletionResponse;
	const choice = body.choices?.[0];
	if (!choice?.message) {
		throw new ProviderError({
			code: "PROVIDER_ERROR",
			message: "Provider returned no choices",
			status: 502,
		});
	}

	const toolCalls = (choice.message.tool_calls ?? [])
		.filter((call) => call.type === "function" || call.function)
		.map((call) => ({
			id: call.id,
			name: call.function.name,
			input: parseArguments({ raw: call.function.arguments ?? "" }),
		}));

	const refused = Boolean(choice.message.refusal);
	return {
		provider: "openai-compatible",
		model: body.model ?? settings.model,
		text: choice.message.content ?? choice.message.refusal ?? "",
		toolCalls,
		stopReason: refused
			? "refusal"
			: mapFinishReason({
					reason: choice.finish_reason,
					hasToolCalls: toolCalls.length > 0,
				}),
		usage: {
			inputTokens: body.usage?.prompt_tokens,
			outputTokens: body.usage?.completion_tokens,
		},
	};
}

async function toProviderError({
	response,
}: {
	response: Response;
}): Promise<ProviderError> {
	let detail = "";
	try {
		const body = (await response.json()) as {
			error?: { message?: string } | string;
		};
		detail =
			typeof body.error === "string" ? body.error : (body.error?.message ?? "");
	} catch {
		// Non-JSON error body; keep only the status.
	}
	const suffix = detail ? `: ${detail}` : "";
	if (response.status === 401 || response.status === 403) {
		return new ProviderError({
			code: "AUTH",
			message: `Provider rejected the API key (check OPENAI_API_KEY)${suffix}`,
			status: 502,
		});
	}
	if (response.status === 429) {
		return new ProviderError({
			code: "RATE_LIMITED",
			message: `Provider rate limit reached${suffix}`,
			status: 429,
		});
	}
	if (response.status === 400 || response.status === 422) {
		return new ProviderError({
			code: "BAD_REQUEST",
			message: `Provider rejected the request${suffix}`,
			status: 502,
		});
	}
	return new ProviderError({
		code: "PROVIDER_ERROR",
		message: `Provider error ${response.status}${suffix}`,
		status: 502,
	});
}
