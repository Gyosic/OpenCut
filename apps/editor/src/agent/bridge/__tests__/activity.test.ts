import { beforeEach, describe, expect, test } from "bun:test";
import { describeActivity, MAX_ACTIVITY } from "../activity";
import { useAgentBridgeStore } from "../bridge-store";

describe("describeActivity", () => {
	test("tool call that changed the project", () => {
		expect(
			describeActivity({
				request: { type: "tool", name: "split_clip", input: {} },
				result: { ok: true, changed: true },
			}),
		).toEqual({
			label: "split_clip",
			ok: true,
			changed: true,
			errorCode: undefined,
		});
	});

	test("read call is not counted as an edit", () => {
		expect(
			describeActivity({
				request: { type: "tool", name: "get_timeline", input: {} },
				result: { ok: true, changed: false },
			}).changed,
		).toBe(false);
	});

	test("failed batch shows its label, size and error code", () => {
		expect(
			describeActivity({
				request: {
					type: "batch",
					label: "trim intro",
					calls: [
						{ name: "split_clip", input: {} },
						{ name: "delete_clips", input: {} },
					],
				},
				result: { ok: false, error: { code: "NOT_FOUND", message: "x" } },
			}),
		).toEqual({
			label: "trim intro (2 edits)",
			ok: false,
			changed: false,
			errorCode: "NOT_FOUND",
		});
	});
});

describe("useAgentBridgeStore", () => {
	beforeEach(() =>
		useAgentBridgeStore.setState({
			activity: [],
			lastClientName: null,
			connectToken: 0,
			connection: "closed",
		}),
	);

	test("keeps the newest entries first, capped", () => {
		const { recordActivity } = useAgentBridgeStore.getState();
		for (let i = 0; i < MAX_ACTIVITY + 5; i++) {
			recordActivity({
				request: { type: "tool", name: `tool_${i}`, input: {} },
				result: { ok: true, changed: false },
			});
		}
		const { activity } = useAgentBridgeStore.getState();
		expect(activity).toHaveLength(MAX_ACTIVITY);
		expect(activity[0].label).toBe(`tool_${MAX_ACTIVITY + 4}`);
	});

	test("records MCP client identity without guessing it from tool names", () => {
		const { recordActivity } = useAgentBridgeStore.getState();
		recordActivity({
			request: {
				type: "tool",
				name: "get_timeline",
				input: {},
				clientName: "codex",
			},
			result: { ok: true },
		});
		expect(useAgentBridgeStore.getState().lastClientName).toBe("codex");
		recordActivity({
			request: { type: "tool", name: "get_timeline", input: {} },
			result: { ok: true },
		});
		expect(useAgentBridgeStore.getState().lastClientName).toBe("codex");
	});

	test("reconnect bumps the connect token", () => {
		useAgentBridgeStore.getState().reconnect();
		expect(useAgentBridgeStore.getState().connectToken).toBe(1);
	});
});
