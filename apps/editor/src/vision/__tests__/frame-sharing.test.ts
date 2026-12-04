import { expect, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { setupEditor, videoClip, t } from "@/agent/__tests__/fixtures";
import { createDefaultAgentToolRegistry } from "@/agent";
import { createEditorMcpServer } from "@/agent/mcp/server";
import { splitFrameResult, MAX_IMAGE_BASE64 } from "@/agent/frame-content";
import { runAgent } from "@/agent/runner/runner";
import { toAnthropicMessages } from "@/agent/llm/server/anthropic";
import { toChatMessages } from "@/agent/llm/server/openai-compatible";
import { modelTurnRequestSchema } from "@/agent/llm/server/provider";
import type { AgentMessage, ModelTurn } from "@/agent/llm/types";
import type { AgentToolResult } from "@/agent/types";
import { SceneJobs, sceneJobs } from "../scene-jobs";

const image = { mimeType: "image/jpeg" as const, data: "dGVzdA==" };
const frame = {
	...image,
	sceneIndex: 0,
	start: 0,
	end: 2,
	sourceTime: 1,
	timelineTime: 1,
};
const output = { jobId: "job", frames: [frame] };
const result: AgentToolResult = {
	ok: true,
	tool: "get_scene_frames",
	changed: false,
	revision: 0,
	output,
};

test("frame access defaults to denied; UI grant/revoke and timeline/source changes invalidate access without undo history", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 2 })],
	});
	const asset = {
		id: "media-video",
		type: "video" as const,
		name: "test.webm",
		file: new File(["video"], "test.webm"),
	};
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const jobs = new SceneJobs({
		editor,
		frames: async function* ({ times }) {
			for (let index = 0; index < times.length; index++)
				yield {
					index,
					width: 1,
					height: 1,
					rgba: new Uint8ClampedArray([255, 0, 0, 255]),
				};
		},
		thumbnail: async () => `data:image/jpeg;base64,${image.data}`,
	});
	try {
		const job = jobs.start({ clipId: "v" });
		expect(() =>
			jobs.setFrameSharing({ jobId: job.id, allowed: true }),
		).toThrow("completed");
		await jobs.wait({ jobId: job.id });
		const input = { jobId: job.id, sceneIndexes: [0] };
		expect(() => jobs.getFrames(input)).toThrow("Enable AI frame sharing");
		jobs.setFrameSharing({ jobId: job.id, allowed: true });
		expect(jobs.getFrames(input)).toEqual({ ...output, jobId: job.id });
		expect(JSON.stringify(jobs.get({ jobId: job.id }))).not.toContain(
			image.data,
		);
		expect(editor.command.canUndo()).toBe(false);
		for (const sceneIndexes of [[], [0, 0], [0, 1, 2, 3], [-1], [0.5], [1]])
			expect(() => jobs.getFrames({ ...input, sceneIndexes })).toThrow();
		jobs.setFrameSharing({ jobId: job.id, allowed: false });
		expect(() => jobs.getFrames(input)).toThrow("Enable AI frame sharing");
		jobs.setFrameSharing({ jobId: job.id, allowed: true });
		editor.timeline.updateElements({
			updates: [{ trackId: "main", elementId: "v", patch: { duration: t(1) } }],
		});
		expect(jobs.get({ jobId: job.id }).framesShared).toBe(false);
		expect(() => jobs.getFrames(input)).toThrow("clip changed");
		editor.timeline.updateElements({
			updates: [{ trackId: "main", elementId: "v", patch: { duration: t(2) } }],
		});
		expect(() => jobs.getFrames(input)).toThrow("Enable AI frame sharing");
		jobs.setFrameSharing({ jobId: job.id, allowed: true });
		media.mockReturnValue([{ ...asset, file: new File(["new"], "test.webm") }]);
		expect(() => jobs.getFrames(input)).toThrow("clip changed");
		const project = editor.project.getActive();
		editor.project.setActiveProject({
			project: { ...project, metadata: { ...project.metadata, id: "other" } },
		});
		expect(() => jobs.getFrames(input)).toThrow("not found");
		editor.project.setActiveProject({ project });
		expect(jobs.get({ jobId: job.id }).framesShared).toBe(false);
	} finally {
		jobs.dispose();
		media.mockRestore();
	}
});

test("agent tool cannot forge consent and uses the bounded read-only frame path", () => {
	const editor = setupEditor({});
	const jobs = sceneJobs({ editor });
	const getter = spyOn(jobs, "getFrames").mockReturnValue(output);
	try {
		const registry = createDefaultAgentToolRegistry();
		const run = (input: unknown) =>
			registry.execute({ editor, call: { name: "get_scene_frames", input } });
		expect(
			run({ jobId: "job", sceneIndexes: [0], allowed: true }),
		).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
		expect(run({ jobId: "job", sceneIndexes: [0, 1, 2, 3] })).toMatchObject({
			ok: false,
			error: { code: "INVALID_INPUT" },
		});
		expect(getter).not.toHaveBeenCalled();
		expect(run({ jobId: "job", sceneIndexes: [0] })).toMatchObject({
			ok: true,
			changed: false,
			output,
		});
		expect(editor.command.canUndo()).toBe(false);
	} finally {
		getter.mockRestore();
		jobs.dispose();
	}
});

test("MCP returns real image content blocks and metadata text without base64 duplication", async () => {
	const server = createEditorMcpServer({
		callEditor: async () => ({ delivered: true, result }),
	});
	const client = new Client({ name: "frame-test", version: "1" });
	const [a, b] = InMemoryTransport.createLinkedPair();
	await server.connect(a);
	await client.connect(b);
	try {
		const response = await client.callTool({
			name: "get_scene_frames",
			arguments: { jobId: "job", sceneIndexes: [0] },
		});
		expect(response.isError).toBe(false);
		expect(response.content).toEqual([
			{
				type: "text",
				text: JSON.stringify(splitFrameResult({ result }).result),
			},
			{ type: "image", ...image },
		]);
		expect(JSON.stringify((response.content as unknown[])[0])).not.toContain(
			image.data,
		);
	} finally {
		await client.close();
		await server.close();
	}
});

test("provider adapters send images as native vision input and preserve tool result pairing", () => {
	const messages: AgentMessage[] = [
		{
			role: "assistant",
			text: "",
			toolCalls: [
				{ id: "a", name: "get_scene_frames", input: {} },
				{ id: "b", name: "get_timeline", input: {} },
			],
		},
		{
			role: "tool_results",
			results: [
				{
					toolCallId: "a",
					isError: false,
					content: "frame metadata",
					images: [image],
				},
				{ toolCallId: "b", isError: false, content: "timeline" },
			],
		},
	];
	expect(
		modelTurnRequestSchema.safeParse({ messages, tools: [] }).success,
	).toBe(true);
	const anthropic = toAnthropicMessages({ messages });
	expect(anthropic[1].content).toEqual([
		{
			type: "tool_result",
			tool_use_id: "a",
			is_error: false,
			content: [
				{ type: "text", text: "frame metadata" },
				{
					type: "image",
					source: {
						type: "base64",
						media_type: image.mimeType,
						data: image.data,
					},
				},
			],
		},
		{
			type: "tool_result",
			tool_use_id: "b",
			is_error: false,
			content: "timeline",
		},
	]);
	const openai = toChatMessages({ system: "system", messages });
	expect(openai.map((message) => message.role)).toEqual([
		"system",
		"assistant",
		"tool",
		"tool",
		"user",
	]);
	expect(openai[4].content).toEqual([
		{
			type: "text",
			text: "Representative images for tool call a; ordered as the frames in its metadata.",
		},
		{
			type: "image_url",
			image_url: { url: `data:image/jpeg;base64,${image.data}` },
		},
	]);
	const invalid = (images: unknown[]) =>
		modelTurnRequestSchema.safeParse({
			tools: [],
			messages: [
				{
					role: "tool_results",
					results: [{ toolCallId: "a", isError: false, content: "", images }],
				},
			],
		}).success;
	expect(invalid([{ ...image, data: "A".repeat(MAX_IMAGE_BASE64 + 4) }])).toBe(
		false,
	);
	expect(invalid([{ ...image, data: "https://example.com/image.jpg" }])).toBe(
		false,
	);
	expect(invalid(Array(4).fill(image))).toBe(false);
	expect(
		modelTurnRequestSchema.safeParse({
			tools: [],
			messages: Array(3).fill({
				role: "tool_results",
				results: [
					{
						toolCallId: "a",
						isError: false,
						content: "",
						images: Array(3).fill(image),
					},
				],
			}),
		}).success,
	).toBe(false);
});

test("runner keeps only references in chat history/events, rechecks consent on replay and drops revoked images", async () => {
	const editor = setupEditor({});
	const jobs = sceneJobs({ editor });
	let allowed = true;
	const getter = spyOn(jobs, "getFrames").mockImplementation(() => {
		if (!allowed) throw new Error("revoked");
		return output;
	});
	const requests: AgentMessage[][] = [];
	const events: unknown[] = [];
	const done: ModelTurn = {
		provider: "anthropic",
		model: "mock",
		text: "done",
		toolCalls: [],
		stopReason: "end_turn",
	};
	try {
		const first = await runAgent({
			editor,
			registry: createDefaultAgentToolRegistry(),
			userText: "look",
			onEvent: (event) => events.push(event),
			callModel: async ({ messages }) => {
				requests.push(structuredClone(messages));
				return requests.length === 1
					? {
							...done,
							text: "",
							toolCalls: [
								{
									id: "frame-call",
									name: "get_scene_frames",
									input: { jobId: "job", sceneIndexes: [0] },
								},
							],
							stopReason: "tool_use",
						}
					: done;
			},
		});
		expect(first.status).toBe("completed");
		expect(JSON.stringify(requests[1])).toContain(image.data);
		expect(JSON.stringify(first.messages)).not.toContain(image.data);
		expect(JSON.stringify(events)).not.toContain(image.data);
		allowed = false;
		await runAgent({
			editor,
			registry: createDefaultAgentToolRegistry(),
			userText: "continue",
			history: first.messages,
			callModel: async ({ messages }) => {
				expect(JSON.stringify(messages)).not.toContain(image.data);
				return done;
			},
		});
	} finally {
		getter.mockRestore();
		jobs.dispose();
	}
});
