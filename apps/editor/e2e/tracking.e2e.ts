import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

/**
 * Replace the detection worker with a stand-in that reports one face moving
 * left → right, and records the frames it was sent (decoded for real).
 */
async function mockVision({ page }: { page: Page }) {
	await page.addInitScript(() => {
		const NativeWorker = window.Worker;
		const state = {
			frames: [] as Array<[number, number]>,
			kinds: [] as string[],
		};
		Object.assign(window, { __vision: state });
		class VisionWorker extends EventTarget {
			onmessage: ((event: MessageEvent) => void) | null = null;
			onerror: ((event: ErrorEvent) => void) | null = null;
			postMessage(message: {
				type: string;
				id: number;
				kind: string;
				width: number;
				height: number;
			}) {
				if (message.type !== "detect") return;
				state.frames.push([message.width, message.height]);
				state.kinds.push(message.kind);
				const step = state.frames.length;
				const detections =
					message.kind === "face"
						? [
								{
									label: "face",
									score: 0.9,
									x: Math.min(0.7, 0.05 + step * 0.03),
									y: 0.3,
									width: 0.25,
									height: 0.35,
								},
							]
						: [
								{
									label: "person",
									score: 0.8,
									x: 0.4,
									y: 0.1,
									width: 0.3,
									height: 0.8,
								},
							];
				setTimeout(
					() =>
						this.onmessage?.(
							new MessageEvent("message", {
								data: { type: "result", id: message.id, detections },
							}),
						),
					5,
				);
			}
			terminate() {}
		}
		window.Worker = function MockWorker(
			url: string | URL,
			options?: WorkerOptions,
		) {
			if (options?.name === "opencut-vision")
				return new VisionWorker() as unknown as Worker;
			return new NativeWorker(url, options);
		} as unknown as typeof Worker;
	});
}

async function importClip({ page, path }: { page: Page; path: string }) {
	const name = path.split("/").pop() as string;
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(path);
	const tile = page
		.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
		.first();
	await expect(tile).toBeVisible();
	await tile.hover();
	await tile.locator("button").first().click();
}

type Clip = {
	id: string;
	effects?: Array<{ type: string; params: Record<string, unknown> }>;
};
const visualClip = async (
	request: Parameters<typeof getTracks>[0]["request"],
) =>
	(await getTracks({ request })).flatMap((track) => track.clips)[0] as
		| Clip
		| undefined;

/**
 * T4.8: the clip panel finds a face in real decoded frames and adds a
 * mosaic that follows it (one undo step); the AI does the same for objects.
 */
test("tracked blur follows a subject from the panel and the AI", async ({
	page,
	request,
}, testInfo) => {
	await mockVision({ page });
	await openNewProject({ page, request });
	await importClip({ page, path: fixture("test-4s.webm") });
	await expect.poll(async () => (await visualClip(request))?.id).toBeTruthy();
	const clip = (await visualClip(request)) as Clip;
	await page.locator(`[data-element-id="${clip.id}"]`).click();
	await page.getByRole("button", { name: "Blending", exact: true }).click();
	const section = page.getByTestId("tracking");
	await section.getByLabel("Target", { exact: true }).selectOption("face");
	await section
		.getByRole("button", { name: "Find and blur", exact: true })
		.click();
	const status = page.getByTestId("tracking-status");
	await expect(status).toHaveAttribute("data-tracking-status", "complete");
	await expect(status).toContainText("follows 1 subjects");

	// 4 s at 5 fps, decoded from the WebM at analysis size.
	const sent = await page.evaluate(
		() =>
			(window as unknown as { __vision: { frames: Array<[number, number]> } })
				.__vision.frames,
	);
	expect(sent).toHaveLength(20);
	expect(sent[0]).toEqual([320, 240]);
	await expect
		.poll(async () =>
			(await visualClip(request))?.effects?.map((effect) => effect.type),
		)
		.toEqual(["mosaic"]);
	await page.screenshot({ path: testInfo.outputPath("tracking.png") });

	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect
		.poll(async () => (await visualClip(request))?.effects ?? [])
		.toEqual([]);

	const started = await bridgeTool<{ id: string }>({
		request,
		name: "track_objects",
		input: {
			clipId: clip.id,
			kind: "object",
			labels: ["person"],
			fps: 2,
			apply: "mosaic",
		},
	});
	expect(started.ok).toBe(true);
	await expect
		.poll(async () =>
			(
				await bridgeTool<{ status: string; tracks: Array<{ label: string }> }>({
					request,
					name: "get_tracking_job",
					input: { jobId: started.output.id },
				})
			).output.tracks.map((track) => track.label),
		)
		.toEqual(["person"]);
	await expect
		.poll(async () => (await visualClip(request))?.effects?.[0]?.params.shape)
		.toBe("ellipse");
});

/**
 * Opt-in check with the real YuNet model (downloads it from the Hugging Face
 * Hub): E2E_REAL_MODELS=1 E2E_FACE_IMAGE=/path/to/photo-with-faces.jpg
 */
test("real face model finds faces in a photo", async ({
	page,
	request,
}, testInfo) => {
	test.skip(
		!process.env.E2E_REAL_MODELS || !process.env.E2E_FACE_IMAGE,
		"real models are opt-in",
	);
	test.setTimeout(240_000);
	await openNewProject({ page, request });
	await importClip({ page, path: process.env.E2E_FACE_IMAGE as string });
	await expect.poll(async () => (await visualClip(request))?.id).toBeTruthy();
	const clip = (await visualClip(request)) as Clip;
	const started = await bridgeTool<{ id: string }>({
		request,
		name: "track_objects",
		input: { clipId: clip.id, kind: "face", apply: "mosaic" },
	});
	expect(started.ok).toBe(true);
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<{ status: string; error?: { message: string } }>({
						request,
						name: "get_tracking_job",
						input: { jobId: started.output.id },
					})
				).output.status,
			{ timeout: 200_000 },
		)
		.toBe("complete");
	const job = await bridgeTool<{ tracks: unknown[] }>({
		request,
		name: "get_tracking_job",
		input: { jobId: started.output.id },
	});
	expect(job.output.tracks.length).toBeGreaterThan(3);
	await page.screenshot({ path: testInfo.outputPath("real-faces.png") });
});
