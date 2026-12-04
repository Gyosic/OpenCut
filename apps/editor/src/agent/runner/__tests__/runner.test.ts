import { describe, expect, test } from "bun:test";
import { AddTrackCommand } from "@/commands/timeline";
import { createDefaultAgentToolRegistry } from "../..";
import { setupEditor, tracksOf } from "../../__tests__/fixtures";
import { modelTurnRequestSchema } from "../../llm/server/provider";
import type {
	AgentMessage,
	AgentToolCallRequest,
	ModelTurn,
} from "../../llm/types";
import {
	AgentRunError,
	type AgentRunEvent,
	type CallModel,
	runAgent,
} from "../runner";

const registry = createDefaultAgentToolRegistry();

function turn(partial: Partial<ModelTurn>): ModelTurn {
	return {
		provider: "anthropic",
		model: "test-model",
		text: "",
		toolCalls: [],
		stopReason: "end_turn",
		...partial,
	};
}

function call(
	id: string,
	name: string,
	input: Record<string, unknown> = {},
): AgentToolCallRequest {
	return { id, name, input };
}

/** Plays back scripted turns and records what the model was sent. */
function scripted(
	turns: Array<ModelTurn | ((messages: AgentMessage[]) => ModelTurn)>,
) {
	const requests: AgentMessage[][] = [];
	const callModel: CallModel = async ({ messages, tools }) => {
		expect(tools.length).toBeGreaterThan(0);
		// Every request must pass the server's own validation.
		modelTurnRequestSchema.parse({ messages, tools });
		requests.push(structuredClone(messages));
		const next = turns[requests.length - 1];
		if (!next) throw new Error("model called more often than scripted");
		return typeof next === "function" ? next(messages) : next;
	};
	return { callModel, requests };
}

const textElements = (editor: ReturnType<typeof setupEditor>) =>
	tracksOf(editor).overlay.flatMap((track) =>
		track.type === "text" ? track.elements : [],
	);

function toolResults(messages: AgentMessage[]) {
	return messages.flatMap((message) =>
		message.role === "tool_results" ? message.results : [],
	);
}

describe("runAgent", () => {
	test("runs requested tools, feeds results back and finishes on end_turn", async () => {
		const editor = setupEditor();
		const { callModel, requests } = scripted([
			turn({
				text: "자막을 넣을게요.",
				stopReason: "tool_use",
				toolCalls: [
					call("c1", "add_text", { text: "안녕하세요", start: 0, duration: 5 }),
				],
			}),
			turn({ text: "0~5초에 자막을 넣었습니다." }),
		]);
		const events: AgentRunEvent["type"][] = [];

		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "0~5초에 '안녕하세요' 자막 넣어줘",
			onEvent: (event) => events.push(event.type),
		});

		expect(result.status).toBe("completed");
		expect(result.iterations).toBe(2);
		expect(result.appliedEdits).toBe(1);
		expect(result.text).toBe("0~5초에 자막을 넣었습니다.");
		expect(textElements(editor)).toHaveLength(1);
		expect(result.messages.map((message) => message.role)).toEqual([
			"user",
			"assistant",
			"tool_results",
			"assistant",
		]);
		const [toolResult] = toolResults(result.messages);
		expect(toolResult.toolCallId).toBe("c1");
		expect(toolResult.isError).toBe(false);
		expect(JSON.parse(toolResult.content).ok).toBe(true);
		// The second request carried the tool result.
		expect(requests[1].at(-1)?.role).toBe("tool_results");
		expect(events).toEqual([
			"model_request",
			"assistant",
			"tool_result",
			"model_request",
			"assistant",
		]);

		// The AI edit is one ordinary undo step.
		editor.command.undo();
		expect(textElements(editor)).toHaveLength(0);
	});

	test("tool failures go back to the model as error results", async () => {
		const editor = setupEditor();
		const { callModel } = scripted([
			turn({
				stopReason: "tool_use",
				toolCalls: [call("c1", "split_clip", { clipId: "missing", time: 1 })],
			}),
			turn({ text: "그 클립을 찾지 못했어요." }),
		]);

		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "split",
		});

		expect(result.status).toBe("completed");
		expect(result.appliedEdits).toBe(0);
		const [toolResult] = toolResults(result.messages);
		expect(toolResult.isError).toBe(true);
		expect(JSON.parse(toolResult.content).error.code).toBe("NOT_FOUND");
	});

	for (const stopReason of ["max_tokens", "refusal"] as const) {
		test(`never runs tool calls of a ${stopReason} turn`, async () => {
			const editor = setupEditor();
			const revision = editor.command.getRevision();
			const { callModel } = scripted([
				turn({
					text: "partial",
					stopReason,
					toolCalls: [
						call("c1", "add_text", { text: "x", start: 0, duration: 1 }),
					],
					native: { provider: "anthropic", content: [{ type: "tool_use" }] },
				}),
			]);

			const result = await runAgent({
				editor,
				registry,
				callModel,
				userText: "go",
			});

			expect(result.status).toBe(stopReason);
			expect(textElements(editor)).toHaveLength(0);
			expect(editor.command.getRevision()).toBe(revision);
			// The stored reply keeps no unanswered tool calls.
			expect(result.messages.at(-1)).toEqual({
				role: "assistant",
				text: "partial",
				toolCalls: [],
			});
			expect(toolResults(result.messages)).toHaveLength(0);
		});
	}

	test("stops at the iteration limit with a valid conversation", async () => {
		const editor = setupEditor();
		const reading = turn({
			stopReason: "tool_use",
			toolCalls: [call("r", "get_timeline")],
		});
		const { callModel, requests } = scripted(Array(3).fill(reading));

		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "loop",
			maxIterations: 3,
		});

		expect(result.status).toBe("iteration_limit");
		expect(result.iterations).toBe(3);
		expect(requests).toHaveLength(3);
		expect(result.messages.at(-1)?.role).toBe("tool_results");
	});

	test("cancelling during the model request returns cancelled without edits", async () => {
		const editor = setupEditor();
		const controller = new AbortController();
		const callModel: CallModel = ({ signal }) =>
			new Promise((_, reject) => {
				signal?.addEventListener("abort", () =>
					reject(new DOMException("aborted", "AbortError")),
				);
				controller.abort();
			});

		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "go",
			signal: controller.signal,
		});

		expect(result.status).toBe("cancelled");
		expect(result.messages).toEqual([{ role: "user", text: "go" }]);
		expect(result.appliedEdits).toBe(0);
	});

	test("cancelling between tool calls skips the rest but answers every call", async () => {
		const editor = setupEditor();
		const controller = new AbortController();
		const { callModel, requests } = scripted([
			turn({
				stopReason: "tool_use",
				toolCalls: [
					call("c1", "add_text", { text: "one", start: 0, duration: 1 }),
					call("c2", "add_text", { text: "two", start: 1, duration: 1 }),
				],
			}),
		]);

		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "go",
			signal: controller.signal,
			onEvent: (event) => {
				if (event.type === "tool_result") controller.abort();
			},
		});

		expect(result.status).toBe("cancelled");
		expect(requests).toHaveLength(1);
		expect(textElements(editor)).toHaveLength(1);
		const results = toolResults(result.messages);
		expect(results.map((entry) => entry.toolCallId)).toEqual(["c1", "c2"]);
		expect(JSON.parse(results[1].content).error.code).toBe("CANCELLED");
	});

	test("an edit planned before the user changed the timeline is rejected", async () => {
		const editor = setupEditor();
		const { callModel } = scripted([
			() => {
				// The user edits while the model is thinking.
				editor.command.execute({ command: new AddTrackCommand("text") });
				return turn({
					stopReason: "tool_use",
					toolCalls: [
						call("r", "get_timeline"),
						call("c1", "add_text", { text: "late", start: 0, duration: 1 }),
					],
				});
			},
			turn({ text: "타임라인이 바뀌어 다시 확인할게요." }),
		]);

		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "go",
		});

		const results = toolResults(result.messages);
		expect(results[0].isError).toBe(false);
		expect(JSON.parse(results[1].content).error.code).toBe("STALE_REVISION");
		expect(textElements(editor)).toHaveLength(0);
		expect(result.appliedEdits).toBe(0);
	});

	test("several edits in one turn build on each other", async () => {
		const editor = setupEditor();
		const { callModel } = scripted([
			turn({
				stopReason: "tool_use",
				toolCalls: [
					call("c1", "add_text", { text: "one", start: 0, duration: 1 }),
					call("c2", "add_text", { text: "two", start: 2, duration: 1 }),
				],
			}),
			turn({ text: "done" }),
		]);

		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "go",
		});

		expect(result.appliedEdits).toBe(2);
		expect(textElements(editor)).toHaveLength(2);
		expect(toolResults(result.messages).every((entry) => !entry.isError)).toBe(
			true,
		);
	});

	test("model errors end the run with their code and keep the history valid", async () => {
		const editor = setupEditor();
		const history: AgentMessage[] = [
			{ role: "user", text: "earlier" },
			{ role: "assistant", text: "ok", toolCalls: [] },
		];
		const callModel: CallModel = async () => {
			throw new AgentRunError({
				code: "NOT_CONFIGURED",
				message: "No provider",
			});
		};

		const result = await runAgent({
			editor,
			registry,
			callModel,
			history,
			userText: "again",
		});

		expect(result.status).toBe("error");
		expect(result.error).toEqual({
			code: "NOT_CONFIGURED",
			message: "No provider",
		});
		expect(result.messages).toEqual([
			...history,
			{ role: "user", text: "again" },
		]);
	});

	test("unexpected exceptions are reported as NETWORK errors", async () => {
		const editor = setupEditor();
		const result = await runAgent({
			editor,
			registry,
			callModel: async () => {
				throw new TypeError("Failed to fetch");
			},
			userText: "go",
		});
		expect(result.status).toBe("error");
		expect(result.error?.code).toBe("NETWORK");
	});

	test("large tool output is truncated", async () => {
		const editor = setupEditor();
		const { callModel } = scripted([
			turn({
				stopReason: "tool_use",
				toolCalls: [
					call("c1", "add_text", {
						text: "가".repeat(40_000),
						start: 0,
						duration: 1,
					}),
				],
			}),
			turn({ text: "done" }),
		]);
		const result = await runAgent({
			editor,
			registry,
			callModel,
			userText: "go",
		});
		const [toolResult] = toolResults(result.messages);
		expect(toolResult.content.length).toBeLessThan(31_000);
		expect(toolResult.content).toContain("[truncated");
	});
});
