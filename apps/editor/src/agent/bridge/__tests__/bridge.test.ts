import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	setupEditor,
	spans,
	tracksOf,
	videoClip,
} from "@/agent/__tests__/fixtures";
import { isLoopbackSameOriginRequest } from "@/agent/llm/server/guard";
import {
	BATCH_TOOL_NAME,
	type CallEditor,
	createEditorMcpServer,
	createHttpCallEditor,
	listMcpTools,
	toBridgeRequest,
} from "@/agent/mcp/server";
import generatedDefinitions from "@/agent/mcp/tool-definitions.generated.json";
import { handleBridgeRequest } from "../client";
import { BridgeHub } from "../hub";
import type { BridgeCallEvent, BridgeRequest } from "../protocol";

function makeHub() {
	let counter = 0;
	return new BridgeHub({ newId: () => `id-${++counter}` });
}

function fakeTab() {
	const events: Array<{ event: string; data: unknown }> = [];
	let closed = false;
	return {
		events,
		get closed() {
			return closed;
		},
		send: (event: string, data: unknown) => events.push({ event, data }),
		close: () => {
			closed = true;
		},
		lastCall: () =>
			events.filter((entry) => entry.event === "call").at(-1)
				?.data as BridgeCallEvent,
	};
}

const TOOL_REQUEST: BridgeRequest = {
	type: "tool",
	name: "get_timeline",
	input: {},
};

describe("BridgeHub", () => {
	test("fails fast with NO_EDITOR when no tab is connected", async () => {
		const response = await makeHub().dispatch({ request: TOOL_REQUEST });
		expect(response).toMatchObject({
			delivered: false,
			error: { code: "NO_EDITOR" },
		});
	});

	test("relays a call to the tab and resolves with its result", async () => {
		const hub = makeHub();
		const tab = fakeTab();
		const { connectionId } = hub.connect(tab);
		expect(tab.events[0]).toEqual({ event: "hello", data: { connectionId } });

		const pending = hub.dispatch({ request: TOOL_REQUEST });
		const call = tab.lastCall();
		expect(call.request).toEqual(TOOL_REQUEST);
		expect(hub.status()).toEqual({ editorConnected: true, pendingCalls: 1 });

		expect(
			hub.resolveCall({
				connectionId: "someone-else",
				callId: call.callId,
				result: { ok: true },
			}),
		).toBe(false);
		expect(
			hub.resolveCall({
				connectionId,
				callId: call.callId,
				result: { ok: true, output: 1 },
			}),
		).toBe(true);
		expect(await pending).toEqual({
			delivered: true,
			result: { ok: true, output: 1 },
		});
		expect(hub.status().pendingCalls).toBe(0);
	});

	test("times out when the tab never answers", async () => {
		const hub = makeHub();
		hub.connect(fakeTab());
		const response = await hub.dispatch({
			request: TOOL_REQUEST,
			timeoutMs: 10,
		});
		expect(response).toMatchObject({
			delivered: false,
			error: { code: "TIMEOUT" },
		});
		expect(hub.status().pendingCalls).toBe(0);
	});

	test("disconnect fails the tab's pending calls", async () => {
		const hub = makeHub();
		const { disconnect } = hub.connect(fakeTab());
		const pending = hub.dispatch({ request: TOOL_REQUEST });
		disconnect();
		expect(await pending).toMatchObject({
			delivered: false,
			error: { code: "EDITOR_DISCONNECTED" },
		});
		expect(hub.status().editorConnected).toBe(false);
	});

	test("a newer tab supersedes the older one", async () => {
		const hub = makeHub();
		const oldTab = fakeTab();
		const old = hub.connect(oldTab);
		const pending = hub.dispatch({ request: TOOL_REQUEST });

		const newTab = fakeTab();
		hub.connect(newTab);
		expect(oldTab.events.at(-1)?.event).toBe("superseded");
		expect(oldTab.closed).toBe(true);
		expect(await pending).toMatchObject({
			delivered: false,
			error: { code: "EDITOR_DISCONNECTED" },
		});

		// The old tab's late disconnect must not drop the new connection.
		old.disconnect();
		expect(hub.status().editorConnected).toBe(true);
		void hub.dispatch({ request: TOOL_REQUEST, timeoutMs: 10 });
		expect(newTab.lastCall()).toBeDefined();
	});
});

describe("handleBridgeRequest (headless editor)", () => {
	const registry = createDefaultAgentToolRegistry();

	test("runs an edit tool as one undoable step", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const result = handleBridgeRequest({
			editor,
			registry,
			request: {
				type: "tool",
				name: "split_clip",
				input: { clipId: "v1", time: 4 },
			},
		});
		expect(result.ok).toBe(true);
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 4],
			[4, 10],
		]);
		editor.command.undo();
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);
	});

	test("rejects a stale expectedRevision without editing", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const stale = editor.command.getRevision() + 5;
		const result = handleBridgeRequest({
			editor,
			registry,
			request: {
				type: "tool",
				name: "split_clip",
				input: { clipId: "v1", time: 4 },
				expectedRevision: stale,
			},
		});
		expect(result).toMatchObject({
			ok: false,
			error: { code: "STALE_REVISION" },
		});
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);
	});

	test("batch rolls back everything when one call fails", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const result = handleBridgeRequest({
			editor,
			registry,
			request: {
				type: "batch",
				label: "two cuts",
				calls: [
					{ name: "split_clip", input: { clipId: "v1", time: 4 } },
					{ name: "split_clip", input: { clipId: "missing", time: 6 } },
				],
			},
		});
		expect(result).toMatchObject({ ok: false, failedIndex: 1 });
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);
	});

	test("invalid input comes back as INVALID_INPUT, not a throw", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const result = handleBridgeRequest({
			editor,
			registry,
			request: {
				type: "tool",
				name: "split_clip",
				input: { clipId: "v1", time: "soon" },
			},
		});
		expect(result).toMatchObject({
			ok: false,
			error: { code: "INVALID_INPUT" },
		});
	});
});

describe("MCP server", () => {
	test("generated tool definitions match the registry (run `bun run agent:tools`)", () => {
		expect(generatedDefinitions).toEqual(
			JSON.parse(
				JSON.stringify(createDefaultAgentToolRegistry().definitions()),
			),
		);
	});

	test("lists every registry tool plus the batch tool, with revision on edits", () => {
		const tools = listMcpTools();
		expect(tools.map((tool) => tool.name)).toEqual([
			...generatedDefinitions.map((definition) => definition.name),
			BATCH_TOOL_NAME,
		]);
		const split = tools.find((tool) => tool.name === "split_clip");
		expect(split?.annotations).toMatchObject({
			readOnlyHint: false,
			destructiveHint: true,
		});
		expect(split?.inputSchema.properties).toHaveProperty("expectedRevision");
		const timeline = tools.find((tool) => tool.name === "get_timeline");
		expect(timeline?.annotations?.readOnlyHint).toBe(true);
		expect(timeline?.inputSchema.properties ?? {}).not.toHaveProperty(
			"expectedRevision",
		);
	});

	test("expectedRevision is split out of the tool input", () => {
		expect(
			toBridgeRequest({
				name: "split_clip",
				args: { clipId: "v1", time: 4, expectedRevision: 7 },
			}),
		).toEqual({
			type: "tool",
			name: "split_clip",
			input: { clipId: "v1", time: 4 },
			expectedRevision: 7,
		});
		expect(
			toBridgeRequest({
				name: BATCH_TOOL_NAME,
				args: { label: "cuts", calls: [{ name: "split_clip", input: {} }] },
			}),
		).toEqual({
			type: "batch",
			label: "cuts",
			calls: [{ name: "split_clip", input: {} }],
			expectedRevision: undefined,
		});
	});

	async function connect(callEditor: CallEditor) {
		const server = createEditorMcpServer({ callEditor });
		const client = new Client({ name: "test", version: "0" });
		const [clientTransport, serverTransport] =
			InMemoryTransport.createLinkedPair();
		await Promise.all([
			server.connect(serverTransport),
			client.connect(clientTransport),
		]);
		return client;
	}

	test("MCP client → server → editor round trip, with instructions", async () => {
		const seen: BridgeRequest[] = [];
		const client = await connect(async (request) => {
			seen.push(request);
			return {
				delivered: true,
				result: { ok: true, tool: "split_clip", output: { rightClipId: "r" } },
			};
		});
		expect(client.getInstructions()).toContain("STALE_REVISION");
		const { tools } = await client.listTools();
		expect(tools.length).toBe(generatedDefinitions.length + 1);

		const result = await client.callTool({
			name: "split_clip",
			arguments: { clipId: "v1", time: 4, expectedRevision: 3 },
		});
		expect(seen).toEqual([
			{
				clientName: "test",
				type: "tool",
				name: "split_clip",
				input: { clipId: "v1", time: 4 },
				expectedRevision: 3,
			},
		]);
		expect(result.isError).toBe(false);
		expect(
			JSON.parse((result.content as Array<{ text: string }>)[0].text),
		).toMatchObject({ ok: true });
	});

	test("tool failures and an unreachable server are MCP errors with a reason", async () => {
		const failing = await connect(async () => ({
			delivered: true,
			result: { ok: false, error: { code: "NOT_FOUND", message: "no clip" } },
		}));
		const notFound = await failing.callTool({
			name: "split_clip",
			arguments: {},
		});
		expect(notFound.isError).toBe(true);

		const noEditor = await connect(async () => ({
			delivered: false,
			error: { code: "NO_EDITOR", message: "open the editor" },
		}));
		const missing = await noEditor.callTool({
			name: "get_timeline",
			arguments: {},
		});
		expect(missing.isError).toBe(true);
		expect((missing.content as Array<{ text: string }>)[0].text).toContain(
			"NO_EDITOR",
		);

		const down = await connect(async () => {
			throw new Error("ECONNREFUSED");
		});
		const unreachable = await down.callTool({
			name: "get_timeline",
			arguments: {},
		});
		expect(unreachable.isError).toBe(true);
		expect((unreachable.content as Array<{ text: string }>)[0].text).toContain(
			"bun run dev",
		);
	});

	test("HTTP forwarder posts JSON to the bridge call route", async () => {
		let captured: { url: string; init: RequestInit } | undefined;
		const callEditor = createHttpCallEditor({
			baseUrl: "http://localhost:3000",
			fetchImpl: (async (url: string, init: RequestInit) => {
				captured = { url, init };
				return Response.json({ delivered: true, result: { ok: true } });
			}) as unknown as typeof fetch,
		});
		expect(await callEditor(TOOL_REQUEST)).toEqual({
			delivered: true,
			result: { ok: true },
		});
		expect(captured?.url).toBe("http://localhost:3000/api/agent/bridge/call");
		expect(
			(captured?.init.headers as Record<string, string>)["content-type"],
		).toBe("application/json");
		expect(JSON.parse(String(captured?.init.body))).toEqual(TOOL_REQUEST);
	});
});

describe("loopback guard", () => {
	const req = (headers: Record<string, string>) =>
		new Request("http://x/api/agent/bridge/call", { headers });

	test("accepts loopback hosts, rejects other hosts and cross origins", () => {
		expect(
			isLoopbackSameOriginRequest({ request: req({ host: "localhost:3000" }) }),
		).toBe(true);
		expect(
			isLoopbackSameOriginRequest({ request: req({ host: "127.0.0.1:3000" }) }),
		).toBe(true);
		expect(
			isLoopbackSameOriginRequest({ request: req({ host: "[::1]:3000" }) }),
		).toBe(true);
		expect(
			isLoopbackSameOriginRequest({
				request: req({
					host: "localhost:3000",
					origin: "http://localhost:3000",
				}),
			}),
		).toBe(true);
		// DNS rebinding: attacker domain resolved to 127.0.0.1 keeps its own Host header.
		expect(
			isLoopbackSameOriginRequest({
				request: req({ host: "evil.example:3000" }),
			}),
		).toBe(false);
		expect(
			isLoopbackSameOriginRequest({
				request: req({
					host: "localhost:3000",
					origin: "https://evil.example",
				}),
			}),
		).toBe(false);
	});
});
