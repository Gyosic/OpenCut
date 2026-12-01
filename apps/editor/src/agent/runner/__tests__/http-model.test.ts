import { describe, expect, test } from "bun:test";
import type { AgentMessage, AgentToolSpec, ModelTurn } from "../../llm/types";
import { createHttpModelCaller } from "../http-model";
import { AgentRunError } from "../runner";

const messages: AgentMessage[] = [{ role: "user", text: "hi" }];
const tools: AgentToolSpec[] = [
	{ name: "get_timeline", description: "read", inputSchema: {} },
];

function fakeFetch(status: number, body: unknown) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetchImpl = (async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		return new Response(
			typeof body === "string" ? body : JSON.stringify(body),
			{ status, headers: { "content-type": "application/json" } },
		);
	}) as unknown as typeof fetch;
	return { fetchImpl, calls };
}

async function rejection(promise: Promise<unknown>): Promise<AgentRunError> {
	try {
		await promise;
	} catch (error) {
		expect(error).toBeInstanceOf(AgentRunError);
		return error as AgentRunError;
	}
	throw new Error("expected a rejection");
}

describe("createHttpModelCaller", () => {
	test("posts the conversation and returns the model turn", async () => {
		const reply: ModelTurn = {
			provider: "anthropic",
			model: "m",
			text: "hello",
			toolCalls: [{ id: "1", name: "get_timeline", input: {} }],
			stopReason: "tool_use",
		};
		const { fetchImpl, calls } = fakeFetch(200, reply);
		const controller = new AbortController();
		const callModel = createHttpModelCaller({
			baseUrl: "http://localhost:3000",
			provider: "openai-compatible",
			model: "chosen-model",
			fetchImpl,
		});

		expect(
			await callModel({ messages, tools, signal: controller.signal }),
		).toEqual(reply);
		expect(calls[0].url).toBe("http://localhost:3000/api/agent/turn");
		expect(calls[0].init.method).toBe("POST");
		expect(calls[0].init.signal).toBe(controller.signal);
		expect(JSON.parse(calls[0].init.body as string)).toEqual({
			messages,
			tools,
			provider: "openai-compatible",
			model: "chosen-model",
		});
	});

	test("maps server error bodies to their codes", async () => {
		const { fetchImpl } = fakeFetch(503, {
			error: { code: "NOT_CONFIGURED", message: "No provider configured" },
		});
		const error = await rejection(
			createHttpModelCaller({ fetchImpl })({ messages, tools }),
		);
		expect(error.code).toBe("NOT_CONFIGURED");
		expect(error.message).toBe("No provider configured");
	});

	test("unknown or missing error bodies become PROVIDER_ERROR", async () => {
		const unknown = fakeFetch(500, { error: { code: "WEIRD", message: "x" } });
		expect(
			(await rejection(createHttpModelCaller(unknown)({ messages, tools })))
				.code,
		).toBe("PROVIDER_ERROR");
		const html = fakeFetch(502, "<html>bad gateway</html>");
		const error = await rejection(
			createHttpModelCaller(html)({ messages, tools }),
		);
		expect(error.code).toBe("PROVIDER_ERROR");
		expect(error.message).toContain("502");
	});

	test("malformed success bodies are BAD_RESPONSE", async () => {
		const { fetchImpl } = fakeFetch(200, { text: "no tool calls field" });
		expect(
			(
				await rejection(
					createHttpModelCaller({ fetchImpl })({ messages, tools }),
				)
			).code,
		).toBe("BAD_RESPONSE");
	});
});
