import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

interface SceneJob {
	id: string;
	status: string;
	stale: boolean;
	framesShared?: boolean;
	scenes: Array<{
		start: number;
		end: number;
		sourceStart: number;
		sourceEnd: number;
		thumbnail?: string;
	}>;
}
async function prepare({
	page,
	request,
}: Parameters<typeof openNewProject>[0]) {
	await openNewProject({ page, request });
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("scenes-3s.webm"));
	const tile = page
		.locator("div.group", { has: page.locator('span[title="scenes-3s.webm"]') })
		.first();
	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).find((track) => track.role === "main")
					?.clips.length,
		)
		.toBe(1);
	const clip = (await getTracks({ request })).find(
		(track) => track.role === "main",
	)?.clips[0];
	if (!clip) throw new Error("Video clip missing");
	return clip;
}

test("scene panel detects actual hard cuts, shows representative images and splits with one undo", async ({
	page,
	request,
}) => {
	const clip = await prepare({ page, request });
	await page.locator(`[data-element-id="${clip.id}"]`).click();
	await page.getByRole("button", { name: "Blending", exact: true }).click();
	const section = page.getByTestId("scene-analysis");
	await section.getByLabel("Sample interval (seconds)").fill("0.25");
	await section
		.getByRole("button", { name: "Detect scenes", exact: true })
		.click();
	await expect(section.locator("[data-scene-status]")).toHaveAttribute(
		"data-scene-status",
		"complete",
	);
	await expect(
		section
			.getByRole("list", { name: "Detected scenes" })
			.getByRole("listitem"),
	).toHaveCount(3);
	await expect(
		section.getByRole("img", { name: "Scene 1 representative frame" }),
	).toBeVisible();
	await expect(
		section.getByRole("img", { name: "Scene 1 representative frame" }),
	).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
	const listed = await bridgeTool<{ jobs: SceneJob[] }>({
		request,
		name: "get_scene_job",
	});
	expect(
		listed.output.jobs[0].scenes.map((scene) => [scene.start, scene.end]),
	).toEqual([
		[0, 1],
		[1, 2],
		[2, 3],
	]);
	expect(
		listed.output.jobs[0].scenes.every(
			(scene) => scene.thumbnail === undefined,
		),
	).toBe(true);
	expect(
		(await getTracks({ request })).find((track) => track.role === "main")
			?.clips,
	).toHaveLength(1);
	const input = { jobId: listed.output.jobs[0].id, sceneIndexes: [0, 2] };
	const client = new Client({ name: "scene-frame-e2e", version: "1" });
	await client.connect(
		new StdioClientTransport({
			command: "bun",
			args: [join(__dirname, "..", "scripts", "opencut-mcp.ts")],
			env: {
				...process.env,
				OPENCUT_URL: new URL(page.url()).origin,
			} as Record<string, string>,
			stderr: "ignore",
		}),
	);
	try {
		const denied = await client.callTool({
			name: "get_scene_frames",
			arguments: input,
		});
		expect(denied.isError).toBe(true);
		expect(JSON.stringify(denied.content)).toContain("PERMISSION_DENIED");
		const sharing = section.getByRole("checkbox", {
			name: "Allow AI frame sharing for this analysis",
		});
		await expect(sharing).not.toBeChecked();
		await sharing.check();
		const granted = await client.callTool({
			name: "get_scene_frames",
			arguments: input,
		});
		expect(granted.isError).toBe(false);
		const content = granted.content as Array<{
			type: string;
			data?: string;
			text?: string;
			mimeType?: string;
		}>;
		expect(content.map((block) => block.type)).toEqual([
			"text",
			"image",
			"image",
		]);
		expect(content[1].mimeType).toBe("image/jpeg");
		expect(content[1].data?.startsWith("/9j/")).toBe(true);
		expect(content[0].text).not.toContain(content[1].data);
		expect(
			JSON.parse(content[0].text ?? "").output.frames.map(
				(frame: { sceneIndex: number; timelineTime: number }) => [
					frame.sceneIndex,
					frame.timelineTime,
				],
			),
		).toEqual([
			[0, 0.5],
			[2, 2.5],
		]);
		await sharing.uncheck();
		const revoked = await client.callTool({
			name: "get_scene_frames",
			arguments: input,
		});
		expect(revoked.isError).toBe(true);
		expect(JSON.stringify(revoked.content)).not.toContain("/9j/");
		await sharing.check();
	} finally {
		await client.close();
	}

	await page.screenshot({
		path: test.info().outputPath("detected-scenes.png"),
	});
	await section
		.getByRole("button", {
			name: "Split at reviewed scene boundaries",
			exact: true,
		})
		.click();
	expect(
		(await getTracks({ request }))
			.find((track) => track.role === "main")
			?.clips.map((clip) => [clip.start, clip.end]),
	).toEqual([
		[0, 1],
		[1, 2],
		[2, 3],
	]);
	await bridgeTool({ request, name: "undo" });
	expect(
		(await getTracks({ request })).find((track) => track.role === "main")
			?.clips[0].id,
	).toBe(clip.id);
	const afterUndo = await bridgeTool<SceneJob>({
		request,
		name: "get_scene_job",
		input: { jobId: listed.output.jobs[0].id },
	});
	expect(afterUndo.output.framesShared).toBe(false);
	await bridgeTool({ request, name: "redo" });
	expect(
		(await getTracks({ request })).find((track) => track.role === "main")
			?.clips,
	).toHaveLength(3);
});

test("MCP scene analysis maps speed, rejects stale edits and returns a valid no-op for one scene", async ({
	page,
	request,
}) => {
	const clip = await prepare({ page, request });
	await bridgeTool({
		request,
		name: "set_clip_speed",
		input: { clipId: clip.id, rate: 2 },
	});
	const start = await bridgeTool<SceneJob>({
		request,
		name: "detect_scenes",
		input: { clipId: clip.id, interval: 0.25, minScene: 0.25 },
	});
	expect(start.ok).toBe(true);
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<SceneJob>({
						request,
						name: "get_scene_job",
						input: { jobId: start.output.id },
					})
				).output.status,
		)
		.toBe("complete");
	const job = await bridgeTool<SceneJob>({
		request,
		name: "get_scene_job",
		input: { jobId: start.output.id },
	});
	expect(
		job.output.scenes.map((scene) => [
			scene.start,
			scene.end,
			scene.sourceStart,
			scene.sourceEnd,
		]),
	).toEqual([
		[0, 0.5, 0, 1],
		[0.5, 1, 1, 2],
		[1, 1.5, 2, 3],
	]);
	await bridgeTool({
		request,
		name: "set_clip_speed",
		input: { clipId: clip.id, rate: 1 },
	});
	const stale = await bridgeTool({
		request,
		name: "split_at_scenes",
		input: { jobId: start.output.id },
	});
	expect(stale.ok).toBe(false);
	expect(stale.error?.code).toBe("STALE_REVISION");
	const one = await bridgeTool<SceneJob>({
		request,
		name: "detect_scenes",
		input: { clipId: clip.id, threshold: 1 },
	});
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<SceneJob>({
						request,
						name: "get_scene_job",
						input: { jobId: one.output.id },
					})
				).output.status,
		)
		.toBe("complete");
	const before = await bridgeTool({ request, name: "get_project_state" });
	const noChange = await bridgeTool({
		request,
		name: "split_at_scenes",
		input: { jobId: one.output.id },
	});
	expect(noChange.ok).toBe(true);
	expect(noChange.revision).toBe(before.revision);
	expect(
		(await getTracks({ request })).find((track) => track.role === "main")
			?.clips,
	).toHaveLength(1);
});

test("app chat sends only UI-approved images and omits them from replay after revocation", async ({
	page,
	request,
}) => {
	await page.route("**/api/agent/config", (route) =>
		route.fulfill({
			json: {
				available: true,
				defaultProvider: "anthropic",
				providers: [{ id: "anthropic", model: "mock" }],
			},
		}),
	);
	const clip = await prepare({ page, request });
	await page.locator(`[data-element-id="${clip.id}"]`).click();
	await page.getByRole("button", { name: "Blending", exact: true }).click();
	const section = page.getByTestId("scene-analysis");
	await section
		.getByRole("button", { name: "Detect scenes", exact: true })
		.click();
	await expect(section.locator("[data-scene-status]")).toHaveAttribute(
		"data-scene-status",
		"complete",
	);
	const job = (
		await bridgeTool<{ jobs: SceneJob[] }>({ request, name: "get_scene_job" })
	).output.jobs[0];
	const sharing = section.getByRole("checkbox", {
		name: "Allow AI frame sharing for this analysis",
	});
	await sharing.check();
	const bodies: Array<{
		messages: Array<{
			role: string;
			results?: Array<{ images?: Array<{ data: string }>; content: string }>;
		}>;
	}> = [];
	await page.route("**/api/agent/turn", (route) => {
		bodies.push(route.request().postDataJSON());
		return route.fulfill({
			json: {
				provider: "anthropic",
				model: "mock",
				text: bodies.length === 1 ? "" : "Frame received",
				toolCalls:
					bodies.length === 1
						? [
								{
									id: "frames",
									name: "get_scene_frames",
									input: { jobId: job.id, sceneIndexes: [0] },
								},
							]
						: [],
				stopReason: bodies.length === 1 ? "tool_use" : "end_turn",
			},
		});
	});
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	const message = page.getByRole("textbox", { name: "Message to the AI" });
	await message.fill("Inspect the approved frame");
	await message.press("Enter");
	await expect(page.locator('[data-chat-role="assistant"]').last()).toHaveText(
		"Frame received",
	);
	expect(bodies).toHaveLength(2);
	const payload = bodies[1].messages.at(-1)?.results?.[0];
	expect(payload?.images?.[0].data.startsWith("/9j/")).toBe(true);
	expect(payload?.content).not.toContain("/9j/");
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await sharing.uncheck();
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await message.fill("Continue without images");
	await message.press("Enter");
	await expect.poll(() => bodies.length).toBe(3);
	expect(JSON.stringify(bodies[2])).not.toContain("/9j/");
	expect(
		(await getTracks({ request })).find((track) => track.role === "main")
			?.clips,
	).toHaveLength(1);
});
