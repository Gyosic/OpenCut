import type {
	ModelTurn,
	ModelTurnErrorBody,
	LLMProviderId,
} from "../llm/types";
import {
	AgentRunError,
	type AgentRunErrorCode,
	type CallModel,
} from "./runner";

const SERVER_CODES = new Set<AgentRunErrorCode>([
	"NOT_CONFIGURED",
	"BAD_REQUEST",
	"AUTH",
	"RATE_LIMITED",
	"PROVIDER_ERROR",
	"FORBIDDEN",
]);

function isModelTurn(value: unknown): value is ModelTurn {
	if (!value || typeof value !== "object") return false;
	const turn = value as Partial<ModelTurn>;
	return (
		typeof turn.text === "string" &&
		Array.isArray(turn.toolCalls) &&
		typeof turn.stopReason === "string" &&
		turn.toolCalls.every(
			(call) =>
				call && typeof call.id === "string" && typeof call.name === "string",
		)
	);
}

/**
 * Model caller backed by the local server proxy (POST /api/agent/turn). The
 * API key stays on the server (D-005); the browser only sends the
 * conversation and tool specs. Aborting `signal` aborts the request, and the
 * server passes the abort on to the provider.
 */
export function createHttpModelCaller({
	baseUrl = "",
	provider,
	model,
	fetchImpl = fetch,
}: {
	baseUrl?: string;
	provider?: LLMProviderId;
	model?: string;
	fetchImpl?: typeof fetch;
} = {}): CallModel {
	return async ({ messages, tools, signal }) => {
		const response = await fetchImpl(`${baseUrl}/api/agent/turn`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				messages,
				tools,
				...(provider ? { provider } : {}),
				...(model ? { model } : {}),
			}),
			signal,
		});
		let body: unknown;
		try {
			body = await response.json();
		} catch {
			body = null;
		}
		if (!response.ok) {
			const error = (body as Partial<ModelTurnErrorBody> | null)?.error;
			const code =
				error && SERVER_CODES.has(error.code as AgentRunErrorCode)
					? (error.code as AgentRunErrorCode)
					: "PROVIDER_ERROR";
			throw new AgentRunError({
				code,
				message:
					typeof error?.message === "string"
						? error.message
						: `Model request failed (HTTP ${response.status})`,
			});
		}
		if (!isModelTurn(body)) {
			throw new AgentRunError({
				code: "BAD_RESPONSE",
				message: "The server returned an unexpected model turn",
			});
		}
		return body;
	};
}
