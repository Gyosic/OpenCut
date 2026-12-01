import { beforeEach, describe, expect, test } from "bun:test";
import { useAgentBridgeStore } from "@/agent/bridge/bridge-store";
import { setupEditor } from "../../__tests__/fixtures";
import type { AgentMessage, ModelTurn } from "../../llm/types";
import { useAgentChatStore } from "../chat-store";
import { AgentRunError, type CallModel, trimHistory } from "../runner";

function turn(partial: Partial<ModelTurn>): ModelTurn {
	return {
		provider: "anthropic",
		model: "m",
		text: "",
		toolCalls: [],
		stopReason: "end_turn",
		...partial,
	};
}

function useModel(callModel: CallModel) {
	useAgentChatStore.setState({ callModel });
}

beforeEach(() => {
	setupEditor();
	useAgentChatStore.getState().setMode("api");
	useAgentChatStore.getState().setSelection({ mode: "api", model: "" });
	useAgentChatStore.getState().reset("project-test");
});

describe("useAgentChatStore", () => {
	test("send shows the exchange and keeps the conversation for the next message", async () => {
		const sent: AgentMessage[][] = [];
		let step = 0;
		useModel(async ({ messages }) => {
			sent.push(structuredClone(messages));
			step++;
			if (step === 1)
				return turn({
					stopReason: "tool_use",
					toolCalls: [
						{
							id: "c1",
							name: "add_text",
							input: { text: "안녕", start: 0, duration: 2 },
						},
					],
				});
			return turn({ text: `done ${step}` });
		});
		const before = useAgentBridgeStore.getState().activity.length;

		await useAgentChatStore.getState().send("  자막 넣어줘  ");
		const state = useAgentChatStore.getState();
		expect(state.running).toBe(false);
		expect(
			state.entries.map((entry) =>
				entry.kind === "tool"
					? `tool:${entry.name}:${entry.changed}`
					: entry.kind,
			),
		).toEqual(["user", "tool:add_text:true", "assistant"]);
		expect(state.entries[0]).toMatchObject({ text: "자막 넣어줘" });
		// The header activity list shows chat edits too.
		expect(useAgentBridgeStore.getState().activity.length).toBe(before + 1);

		await useAgentChatStore.getState().send("다음");
		expect(sent[2].map((message) => message.role)).toEqual([
			"user",
			"assistant",
			"tool_results",
			"assistant",
			"user",
		]);
	});

	test("ignores empty input and a second send while running", async () => {
		let release: (value: ModelTurn) => void = () => {};
		let calls = 0;
		useModel(
			() =>
				new Promise((resolve) => {
					calls++;
					release = resolve;
				}),
		);
		await useAgentChatStore.getState().send("   ");
		expect(useAgentChatStore.getState().entries).toHaveLength(0);

		const first = useAgentChatStore.getState().send("one");
		await useAgentChatStore.getState().send("two");
		expect(calls).toBe(1);
		release(turn({ text: "ok" }));
		await first;
		expect(useAgentChatStore.getState().entries).toHaveLength(2);
	});

	test("stop cancels the run and shows a cancelled notice", async () => {
		useModel(
			({ signal }) =>
				new Promise((_, reject) =>
					signal?.addEventListener("abort", () =>
						reject(new DOMException("aborted", "AbortError")),
					),
				),
		);
		const run = useAgentChatStore.getState().send("go");
		expect(useAgentChatStore.getState().running).toBe(true);
		useAgentChatStore.getState().stop();
		await run;
		const { entries, running } = useAgentChatStore.getState();
		expect(running).toBe(false);
		expect(entries.at(-1)).toMatchObject({
			kind: "status",
			status: "cancelled",
		});
	});

	test("errors show their code; reset during a run discards its result", async () => {
		useModel(async () => {
			throw new AgentRunError({ code: "AUTH", message: "bad key" });
		});
		await useAgentChatStore.getState().send("go");
		expect(useAgentChatStore.getState().entries.at(-1)).toMatchObject({
			kind: "status",
			status: "error",
			error: { code: "AUTH", message: "bad key" },
		});

		let release: (value: ModelTurn) => void = () => {};
		useModel(() => new Promise((resolve) => (release = resolve)));
		const run = useAgentChatStore.getState().send("again");
		useAgentChatStore.getState().reset("other-project");
		release(turn({ text: "late" }));
		await run;
		const state = useAgentChatStore.getState();
		expect(state.projectId).toBe("other-project");
		expect(state.entries).toEqual([]);
		expect(state.messages).toEqual([]);
	});
});

describe("trimHistory", () => {
	const exchange = (n: number): AgentMessage[] => [
		{ role: "user", text: `u${n}` },
		{
			role: "assistant",
			text: "",
			toolCalls: [{ id: `c${n}`, name: "get_timeline", input: {} }],
		},
		{
			role: "tool_results",
			results: [{ toolCallId: `c${n}`, content: "{}", isError: false }],
		},
		{ role: "assistant", text: `a${n}`, toolCalls: [] },
	];

	test("keeps short histories and drops whole old exchanges", () => {
		const messages = [...exchange(1), ...exchange(2), ...exchange(3)];
		expect(trimHistory({ messages, maxMessages: 20 })).toBe(messages);
		const trimmed = trimHistory({ messages, maxMessages: 6 });
		expect(trimmed).toEqual(exchange(3));
		expect(trimmed[0]).toEqual({ role: "user", text: "u3" });
	});

	test("returns nothing when no user message fits", () => {
		expect(trimHistory({ messages: exchange(1), maxMessages: 2 })).toEqual([]);
	});
});

describe("useAgentChatStore in Claude CLI mode", () => {
	function ndjson(events: unknown[], { hang = false } = {}) {
		const lines = events.map((event) => `${JSON.stringify(event)}\n`);
		return (_url: string, init: RequestInit) =>
			Promise.resolve(
				new Response(
					new ReadableStream({
						start(controller) {
							for (const line of lines)
								controller.enqueue(new TextEncoder().encode(line));
							if (!hang) controller.close();
							init.signal?.addEventListener("abort", () =>
								controller.error(new DOMException("aborted", "AbortError")),
							);
						},
					}),
				),
			);
	}

	test("shows CLI text and tool calls and resumes the same CLI session", async () => {
		const bodies: unknown[] = [];
		const respond = ndjson([
			{ type: "session", sessionId: "22222222-2222-4222-8222-222222222222" },
			{ type: "tool_use", id: "t1", name: "mcp__opencut__add_text" },
			{ type: "tool_result", toolUseId: "t1", isError: false },
			{ type: "tool_use", id: "t2", name: "mcp__opencut__get_timeline" },
			{ type: "tool_result", toolUseId: "t2", isError: false },
			{ type: "text", text: "넣었어요" },
			{ type: "done", isError: false },
		]);
		useAgentChatStore.setState({
			fetchImpl: (url, init) => {
				bodies.push(JSON.parse(String(init.body)));
				return respond(url, init);
			},
		});
		useAgentChatStore.getState().setMode("cli");

		await useAgentChatStore.getState().send("자막");
		const state = useAgentChatStore.getState();
		expect(state.running).toBe(false);
		expect(
			state.entries.map((entry) =>
				entry.kind === "tool"
					? `${entry.name}:${entry.changed}:${entry.pending ?? false}`
					: entry.kind,
			),
		).toEqual([
			"user",
			"add_text:true:false",
			"get_timeline:false:false",
			"assistant",
		]);
		expect(state.cliSessionId).toBe("22222222-2222-4222-8222-222222222222");

		await useAgentChatStore.getState().send("다음");
		expect(bodies).toEqual([
			{ message: "자막" },
			{ message: "다음", sessionId: "22222222-2222-4222-8222-222222222222" },
		]);
		// A new conversation forgets the CLI session.
		useAgentChatStore.getState().reset();
		expect(useAgentChatStore.getState().cliSessionId).toBeNull();
	});

	test("changing model or provider clears the CLI session and sends the selection", async () => {
		const bodies: unknown[] = [];
		useAgentChatStore.setState({
			fetchImpl: (url, init) => {
				bodies.push(JSON.parse(String(init.body)));
				return ndjson([
					{
						type: "session",
						sessionId: "33333333-3333-4333-8333-333333333333",
						model: "resolved-model",
					},
					{ type: "done", isError: false },
				])(url, init);
			},
		});
		useAgentChatStore.getState().setSelection({ mode: "cli", model: "sonnet" });
		await useAgentChatStore.getState().send("first");
		expect(useAgentChatStore.getState().actualModel).toBe("resolved-model");
		useAgentChatStore
			.getState()
			.setSelection({ mode: "codex", model: "selected-model" });
		expect(useAgentChatStore.getState().cliSessionId).toBeNull();
		expect(useAgentChatStore.getState().entries).toEqual([]);
		expect(useAgentChatStore.getState().actualModel).toBeNull();
		await useAgentChatStore.getState().send("second");
		expect(bodies).toEqual([
			{ message: "first", model: "sonnet" },
			{ message: "second", provider: "codex", model: "selected-model" },
		]);
	});

	test("errors and stop are shown as status notices", async () => {
		useAgentChatStore.getState().setMode("cli");
		useAgentChatStore.setState({
			fetchImpl: ndjson([
				{ type: "error", code: "CLI_FAILED", message: "Not logged in" },
			]),
		});
		await useAgentChatStore.getState().send("go");
		expect(useAgentChatStore.getState().entries.at(-1)).toMatchObject({
			kind: "status",
			status: "error",
			error: { code: "CLI_FAILED", message: "Not logged in" },
		});

		useAgentChatStore.setState({
			fetchImpl: ndjson(
				[{ type: "tool_use", id: "t1", name: "mcp__opencut__add_text" }],
				{ hang: true },
			),
		});
		const run = useAgentChatStore.getState().send("again");
		await new Promise((resolve) => setTimeout(resolve, 20));
		useAgentChatStore.getState().stop();
		await run;
		const { entries, running } = useAgentChatStore.getState();
		expect(running).toBe(false);
		expect(entries.at(-1)).toMatchObject({
			kind: "status",
			status: "cancelled",
		});
		// The call that never answered is no longer shown as running.
		expect(entries.find((entry) => entry.kind === "tool")).toMatchObject({
			pending: false,
		});
	});
});
