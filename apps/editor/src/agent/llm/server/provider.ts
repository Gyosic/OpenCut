import { MAX_REQUEST_IMAGES, toolImageSchema } from "../../frame-content";
import { modelIdSchema } from "../../cli/models";
import { z } from "zod";
import type { ModelTurn, ModelTurnRequest } from "../types";
import { runAnthropicTurn } from "./anthropic";
import { type ProviderSettings, resolveProvider } from "./config";
import { ProviderError } from "./errors";
import { runOpenAICompatibleTurn } from "./openai-compatible";
import { AGENT_SYSTEM_PROMPT } from "./system-prompt";

const MAX_MESSAGES = 400;
/** Request sanity bound, not a design limit: OpenAI-compatible APIs accept 128 tools. */
const MAX_TOOLS = 128;

const toolCallSchema = z.object({
	id: z.string().min(1).max(256),
	name: z.string().min(1).max(128),
	input: z.unknown(),
});

const messageSchema = z.discriminatedUnion("role", [
	z.object({ role: z.literal("user"), text: z.string().max(20_000) }),
	z.object({
		role: z.literal("assistant"),
		text: z.string(),
		toolCalls: z.array(toolCallSchema),
		native: z
			.object({
				provider: z.enum(["anthropic", "openai-compatible"]),
				content: z.unknown(),
			})
			.optional(),
	}),
	z.object({
		role: z.literal("tool_results"),
		results: z
			.array(
				z.object({
					toolCallId: z.string().min(1).max(256),
					content: z.string(),
					isError: z.boolean(),
					images: z.array(toolImageSchema).max(3).optional(),
				}),
			)
			.min(1),
	}),
]);

export const modelTurnRequestSchema = z
	.object({
		messages: z.array(messageSchema).min(1).max(MAX_MESSAGES),
		tools: z
			.array(
				z.object({
					name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, "invalid tool name"),
					description: z.string().max(4_000),
					inputSchema: z.record(z.string(), z.unknown()),
				}),
			)
			.max(MAX_TOOLS),
		provider: z.enum(["anthropic", "openai-compatible"]).optional(),
		model: modelIdSchema.optional(),
	})
	.superRefine((request, ctx) => {
		const count = request.messages.reduce(
			(total, message) =>
				total +
				(message.role === "tool_results"
					? message.results.reduce(
							(n, result) => n + (result.images?.length ?? 0),
							0,
						)
					: 0),
			0,
		);
		if (count > MAX_REQUEST_IMAGES)
			ctx.addIssue({
				code: "custom",
				path: ["messages"],
				message: "Too many representative images in one request",
			});
	}) satisfies z.ZodType<ModelTurnRequest>;

export async function runModelTurn({
	request,
	signal,
	settings,
}: {
	request: ModelTurnRequest;
	signal?: AbortSignal;
	/** Injected in tests; defaults to the env-configured provider. */
	settings?: ProviderSettings | null;
}): Promise<ModelTurn> {
	const configuredProvider =
		settings === undefined
			? resolveProvider({ requested: request.provider })
			: settings;
	if (!configuredProvider) {
		throw new ProviderError({
			code: "NOT_CONFIGURED",
			message: request.provider
				? `Provider "${request.provider}" is not configured on this server`
				: "No LLM provider is configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY + OPENAI_MODEL in apps/editor/.env.local",
			status: 503,
		});
	}

	const provider = {
		...configuredProvider,
		model: request.model ?? configuredProvider.model,
	};
	const args = {
		system: AGENT_SYSTEM_PROMPT,
		messages: request.messages,
		tools: request.tools,
		signal,
	};
	switch (provider.id) {
		case "anthropic":
			return runAnthropicTurn({ settings: provider, ...args });
		case "openai-compatible":
			return runOpenAICompatibleTurn({ settings: provider, ...args });
	}
}
