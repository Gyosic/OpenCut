import { expect, test } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

interface SceneJob {
	id: string;
	status: string;
	stale: boolean;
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
