import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import { runAnthropicTurn, toAnthropicMessages } from "../server/anthropic";
import {
	type AnthropicSettings,
	getProviderSettings,
	type OpenAICompatibleSettings,
	resolveProvider,
} from "../server/config";
import { ProviderError } from "../server/errors";
import { isSameOriginJsonRequest } from "../server/guard";
import {
	runOpenAICompatibleTurn,
	toChatMessages,
} from "../server/openai-compatible";
import { modelTurnRequestSchema, runModelTurn } from "../server/provider";
import type { AgentMessage, AgentToolSpec } from "../types";

const SECRET = "sk-test-secret-value";

const TOOLS: AgentToolSpec[] = [
	{
		name: "split_clip",
		description: "Split a clip",
		inputSchema: {
			type: "object",
			properties: { elementId: { type: "string" }, time: { type: "number" } },
			required: ["elementId", "time"],
		},
	},
];

const CONVERSATION: AgentMessage[] = [
	{ role: "user", text: "3초에서 잘라줘" },
	{
		role: "assistant",
		text: "자르겠습니다.",
		toolCalls: [
			{ id: "call_1", name: "split_clip", input: { elementId: "e1", time: 3 } },
		],
	},
	{
		role: "tool_results",
		results: [{ toolCallId: "call_1", content: '{"ok":true}', isError: false }],
	},
];

describe("message conversion", () => {
	test("anthropic: tool calls become tool_use blocks, results one user message", () => {
		const out = toAnthropicMessages({ messages: CONVERSATION });
		expect(out).toHaveLength(3);
		expect(out[1]).toEqual({
			role: "assistant",
			content: [
				{ type: "text", text: "자르겠습니다." },
				{
					type: "tool_use",
					id: "call_1",
					name: "split_clip",
					input: { elementId: "e1", time: 3 },
				},
			],
		});
		expect(out[2]).toEqual({
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "call_1",
					content: '{"ok":true}',
					is_error: false,
				},
			],
		});
	});

	test("anthropic: native content is replayed verbatim (thinking blocks kept)", () => {
		const native = [
			{ type: "thinking", thinking: "", signature: "sig" },
			{ type: "tool_use", id: "toolu_1", name: "get_timeline", input: {} },
		];
		const out = toAnthropicMessages({
			messages: [
				{ role: "user", text: "hi" },
				{
					role: "assistant",
					text: "",
					toolCalls: [{ id: "toolu_1", name: "get_timeline", input: {} }],
					native: { provider: "anthropic", content: native },
				},
			],
		});
		expect(out[1].content).toBe(native as never);
	});

	test("openai: system first, tool_calls with JSON arguments, one tool message per result", () => {
		const out = toChatMessages({ system: "SYS", messages: CONVERSATION });
		expect(out[0]).toEqual({ role: "system", content: "SYS" });
		expect(out[2]).toEqual({
			role: "assistant",
			content: "자르겠습니다.",
			tool_calls: [
				{
					id: "call_1",
					type: "function",
					function: {
						name: "split_clip",
						arguments: '{"elementId":"e1","time":3}',
					},
				},
			],
		});
		expect(out[3]).toEqual({
			role: "tool",
			tool_call_id: "call_1",
			content: '{"ok":true}',
		});
	});
});

describe("openai-compatible provider", () => {
	const settings: OpenAICompatibleSettings = {
		id: "openai-compatible",
		apiKey: SECRET,
		baseURL: "http://compat.invalid/v1",
		model: "test-model",
	};

	test("sends a Chat Completions request and parses tool calls", async () => {
		let captured: { url: string; init: RequestInit } | undefined;
		const fetchImpl = (async (url: string, init: RequestInit) => {
			captured = { url, init };
			return Response.json({
				model: "test-model",
				choices: [
					{
						finish_reason: "tool_calls",
						message: {
							content: null,
							tool_calls: [
								{
									id: "call_9",
									type: "function",
									function: {
										name: "split_clip",
										arguments: '{"elementId":"e1","time":2.5}',
									},
								},
								{
									id: "call_10",
									type: "function",
									function: { name: "split_clip", arguments: "{broken" },
								},
							],
						},
					},
				],
				usage: { prompt_tokens: 10, completion_tokens: 5 },
			});
		}) as unknown as typeof fetch;

		const turn = await runOpenAICompatibleTurn({
			settings,
			system: "SYS",
			messages: [{ role: "user", text: "split" }],
			tools: TOOLS,
			fetchImpl,
		});

		expect(captured?.url).toBe("http://compat.invalid/v1/chat/completions");
		const headers = captured?.init.headers as Record<string, string>;
		expect(headers.authorization).toBe(`Bearer ${SECRET}`);
		const body = JSON.parse(String(captured?.init.body));
		expect(body.model).toBe("test-model");
		expect(body.tools[0]).toEqual({
			type: "function",
			function: {
				name: "split_clip",
				description: "Split a clip",
				parameters: TOOLS[0].inputSchema,
			},
		});

		expect(turn.stopReason).toBe("tool_use");
		expect(turn.toolCalls[0]).toEqual({
			id: "call_9",
			name: "split_clip",
			input: { elementId: "e1", time: 2.5 },
		});
		// Unparseable arguments are passed through for zod to reject, not thrown.
		expect(turn.toolCalls[1].input).toEqual({
			__unparseable_arguments: "{broken",
		});
		expect(turn.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
	});

	test.each([
		[401, "AUTH"],
		[429, "RATE_LIMITED"],
		[400, "BAD_REQUEST"],
		[500, "PROVIDER_ERROR"],
	] as const)("HTTP %i maps to %s without leaking the key", async (status, code) => {
		const fetchImpl = (async () =>
			Response.json(
				{ error: { message: "nope" } },
				{ status },
			)) as unknown as typeof fetch;
		const error = await runOpenAICompatibleTurn({
			settings,
			system: "SYS",
			messages: [{ role: "user", text: "x" }],
			tools: [],
			fetchImpl,
		}).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ProviderError);
		expect((error as ProviderError).code).toBe(code);
		expect((error as ProviderError).message).not.toContain(SECRET);
	});
});

describe("anthropic provider (local SSE server)", () => {
	let server: ReturnType<typeof Bun.serve>;
	let lastBody: Record<string, unknown> | undefined;
	let lastHeaders: Headers | undefined;
	let mode: "tool_use" | "auth_error" = "tool_use";

	const sse = (events: Array<[string, unknown]>) =>
		events
			.map(
				([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
			)
			.join("");

	beforeAll(() => {
		server = Bun.serve({
			port: 0,
			async fetch(request) {
				lastHeaders = request.headers;
				lastBody = (await request.json()) as Record<string, unknown>;
				if (mode === "auth_error") {
					return Response.json(
						{
							type: "error",
							error: {
								type: "authentication_error",
								message: "invalid x-api-key",
							},
						},
						{ status: 401 },
					);
				}
				const body = sse([
					[
						"message_start",
						{
							type: "message_start",
							message: {
								id: "msg_1",
								type: "message",
								role: "assistant",
								model: "claude-opus-5-5",
								content: [],
								stop_reason: null,
								stop_sequence: null,
								usage: { input_tokens: 42, output_tokens: 1 },
							},
						},
					],
					[
						"content_block_start",
						{
							type: "content_block_start",
							index: 0,
							content_block: { type: "text", text: "" },
						},
					],
					[
						"content_block_delta",
						{
							type: "content_block_delta",
							index: 0,
							delta: { type: "text_delta", text: "자를게요." },
						},
					],
					["content_block_stop", { type: "content_block_stop", index: 0 }],
					[
						"content_block_start",
						{
							type: "content_block_start",
							index: 1,
							content_block: {
								type: "tool_use",
								id: "toolu_1",
								name: "split_clip",
								input: {},
							},
						},
					],
					[
						"content_block_delta",
						{
							type: "content_block_delta",
							index: 1,
							delta: {
								type: "input_json_delta",
								partial_json: '{"elementId":"e1",',
							},
						},
					],
					[
						"content_block_delta",
						{
							type: "content_block_delta",
							index: 1,
							delta: { type: "input_json_delta", partial_json: '"time":3}' },
						},
					],
					["content_block_stop", { type: "content_block_stop", index: 1 }],
					[
						"message_delta",
						{
							type: "message_delta",
							delta: { stop_reason: "tool_use", stop_sequence: null },
							usage: { output_tokens: 20 },
						},
					],
					["message_stop", { type: "message_stop" }],
				]);
				return new Response(body, {
					headers: { "content-type": "text/event-stream" },
				});
			},
		});
	});
	afterAll(() => server.stop(true));

	const settings: AnthropicSettings = {
		id: "anthropic",
		apiKey: SECRET,
		model: "claude-opus-5-5",
		effort: "high",
	};

	test("streams a turn and returns text, tool calls and native content", async () => {
		mode = "tool_use";
		const turn = await runAnthropicTurn({
			settings,
			system: "SYS",
			messages: [{ role: "user", text: "3초에서 잘라줘" }],
			tools: TOOLS,
			baseURL: server.url.origin,
		});

		expect(turn.text).toBe("자를게요.");
		expect(turn.stopReason).toBe("tool_use");
		expect(turn.toolCalls).toEqual([
			{
				id: "toolu_1",
				name: "split_clip",
				input: { elementId: "e1", time: 3 },
			},
		]);
		expect(turn.native?.provider).toBe("anthropic");
		expect((turn.native?.content as unknown[]).length).toBe(2);
		expect(turn.usage).toEqual({ inputTokens: 42, outputTokens: 20 });

		// SDK 1.x sends the key as a bearer token.
		expect(lastHeaders?.get("authorization")).toBe(`Bearer ${SECRET}`);
		expect(lastHeaders?.get("anthropic-beta")).toContain(
			"server-side-fallback-2026-07-01",
		);
		expect(lastBody?.model).toBe("claude-opus-5-5");
		expect(lastBody?.stream).toBe(true);
		expect(lastBody?.fallbacks).toBe("default");
		expect(lastBody?.output_config).toEqual({ effort: "high" });
		expect(lastBody?.cache_control).toEqual({ type: "ephemeral" });
		expect(lastBody?.thinking).toBeUndefined();
		expect(
			(lastBody?.tools as Array<Record<string, unknown>>)[0],
		).toMatchObject({
			name: "split_clip",
			eager_input_streaming: true,
		});
	});

	test("does not send fallbacks for models without server-side fallback", async () => {
		mode = "tool_use";
		await runAnthropicTurn({
			settings: { ...settings, model: "claude-haiku-5-5" },
			system: "SYS",
			messages: [{ role: "user", text: "x" }],
			tools: TOOLS,
			baseURL: server.url.origin,
		});
		expect(lastBody?.fallbacks).toBeUndefined();
		expect(lastHeaders?.get("anthropic-beta")).toBeNull();
	});

	test("maps 401 to AUTH without leaking the key", async () => {
		mode = "auth_error";
		const error = await runAnthropicTurn({
			settings,
			system: "SYS",
			messages: [{ role: "user", text: "x" }],
			tools: [],
			baseURL: server.url.origin,
		}).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ProviderError);
		expect((error as ProviderError).code).toBe("AUTH");
		expect((error as ProviderError).message).not.toContain(SECRET);
	});
});

describe("config and dispatch", () => {
	const KEYS = [
		"ANTHROPIC_API_KEY",
		"ANTHROPIC_MODEL",
		"ANTHROPIC_EFFORT",
		"OPENAI_API_KEY",
		"OPENAI_MODEL",
		"OPENAI_BASE_URL",
		"AGENT_PROVIDER",
	];
	const saved: Record<string, string | undefined> = {};
	beforeAll(() => {
		for (const key of KEYS) saved[key] = process.env[key];
	});
	afterEach(() => {
		for (const key of KEYS) {
			if (saved[key] === undefined) delete process.env[key];
			else process.env[key] = saved[key];
		}
	});
	const clear = () => {
		for (const key of KEYS) delete process.env[key];
	};

	test("dispatch applies the requested model to the configured provider", async () => {
		let body: { model?: string } = {};
		const server = Bun.serve({
			port: 0,
			async fetch(request) {
				body = (await request.json()) as { model?: string };
				return Response.json({
					model: body.model,
					choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
				});
			},
		});
		try {
			const turn = await runModelTurn({
				request: {
					messages: [{ role: "user", text: "hi" }],
					tools: [],
					model: "selected-model",
				},
				settings: {
					id: "openai-compatible",
					apiKey: SECRET,
					model: "default-model",
					baseURL: server.url.origin,
				},
			});
			expect(body.model).toBe("selected-model");
			expect(turn.model).toBe("selected-model");
		} finally {
			server.stop(true);
		}
	});

	test("no env -> no providers, runModelTurn reports NOT_CONFIGURED", async () => {
		clear();
		expect(getProviderSettings()).toEqual([]);
		const error = await runModelTurn({
			request: { messages: [{ role: "user", text: "x" }], tools: [] },
		}).catch((e: unknown) => e);
		expect((error as ProviderError).code).toBe("NOT_CONFIGURED");
		expect((error as ProviderError).status).toBe(503);
	});

	test("reads both providers, defaults and AGENT_PROVIDER preference", () => {
		clear();
		process.env.ANTHROPIC_API_KEY = SECRET;
		process.env.ANTHROPIC_EFFORT = "bogus";
		process.env.OPENAI_API_KEY = "sk-other";
		process.env.OPENAI_MODEL = "gpt-x";
		process.env.OPENAI_BASE_URL = "http://localhost:1234/v1/";
		const providers = getProviderSettings();
		expect(providers[0]).toMatchObject({
			id: "anthropic",
			model: "claude-opus-5-5",
			effort: "high",
		});
		expect(providers[1]).toMatchObject({
			id: "openai-compatible",
			baseURL: "http://localhost:1234/v1",
		});
		expect(resolveProvider({})?.id).toBe("anthropic");
		process.env.AGENT_PROVIDER = "openai-compatible";
		expect(resolveProvider({})?.id).toBe("openai-compatible");
		expect(resolveProvider({ requested: "anthropic" })?.id).toBe("anthropic");
	});

	test("OpenAI-compatible needs a model", () => {
		clear();
		process.env.OPENAI_API_KEY = "sk-other";
		expect(getProviderSettings()).toEqual([]);
	});
});

describe("request validation and origin guard", () => {
	test("schema accepts a valid turn and rejects malformed input", () => {
		expect(
			modelTurnRequestSchema.safeParse({ messages: CONVERSATION, tools: TOOLS })
				.success,
		).toBe(true);
		expect(
			modelTurnRequestSchema.safeParse({ messages: [], tools: [] }).success,
		).toBe(false);
		expect(
			modelTurnRequestSchema.safeParse({
				messages: [{ role: "user", text: "x" }],
				tools: [{ name: "bad name!", description: "", inputSchema: {} }],
			}).success,
		).toBe(false);
		expect(
			modelTurnRequestSchema.safeParse({
				messages: [{ role: "system", text: "x" }],
				tools: [],
			}).success,
		).toBe(false);
	});

	const req = (headers: Record<string, string>) =>
		new Request("http://localhost:3000/api/agent/turn", {
			method: "POST",
			headers,
		});

	test("guard allows same-origin JSON and rejects cross-origin or non-JSON", () => {
		expect(
			isSameOriginJsonRequest({
				request: req({
					"content-type": "application/json",
					host: "localhost:3000",
					origin: "http://localhost:3000",
				}),
			}),
		).toBe(true);
		expect(
			isSameOriginJsonRequest({
				request: req({
					"content-type": "application/json",
					host: "localhost:3000",
				}),
			}),
		).toBe(true);
		expect(
			isSameOriginJsonRequest({
				request: req({
					"content-type": "application/json",
					host: "localhost:3000",
					origin: "https://evil.example",
				}),
			}),
		).toBe(false);
		expect(
			isSameOriginJsonRequest({
				request: req({
					"content-type": "text/plain",
					host: "localhost:3000",
					origin: "http://localhost:3000",
				}),
			}),
		).toBe(false);
	});
});
