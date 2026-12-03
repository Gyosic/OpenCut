import { readFile } from "node:fs/promises";
import { type Page, expect, test } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

/** Frame number encoded in the fixture's red channel (k·8). */
const frameOf = (red: number) => Math.round(red / 8);

async function previewFrame(page: Page): Promise<number> {
	const png = await page
		.getByTestId("preview-canvas")
		.locator("canvas")
		.screenshot();
	const red = await page.evaluate(async (base64) => {
		const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
		const bitmap = await createImageBitmap(blob);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		ctx.drawImage(bitmap, 0, 0);
		const { data } = ctx.getImageData(
			bitmap.width / 2 - 2,
			bitmap.height / 2 - 2,
			4,
			4,
		);
		let sum = 0;
		for (let i = 0; i < data.length; i += 4) sum += data[i];
		return sum / (data.length / 4);
	}, png.toString("base64"));
	return frameOf(red);
}

/**
 * T6.1 (D-042): a 15 fps WebM stores millisecond timestamps, so one frame in
 * three starts just after k/15 s. Preview stepping and export must still show
 * every source frame once, in order.
 */
test("every source frame shows once in preview steps and in the export", async ({
	page,
	request,
}) => {
	test.setTimeout(120_000);
	await openNewProject({ page, request });
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("frames-15fps-2s.webm"));
	const tile = page
		.locator("div.group", {
			has: page.locator('span[title="frames-15fps-2s.webm"]'),
		})
		.first();
	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
		)
		.toBe(1);
	expect(
		(await bridgeTool<{ fps: number }>({ request, name: "get_project_state" }))
			.output.fps,
	).toBe(15);

	// Preview: step one frame at a time from the start.
	await page.evaluate(() =>
		(document.activeElement as HTMLElement | null)?.blur(),
	);
	await page.mouse.click(700, 820);
	await page.keyboard.press("Home");
	const shown: number[] = [];
	for (let frame = 0; frame < 30; frame++) {
		await expect.poll(() => previewFrame(page)).toBe(frame);
		shown.push(await previewFrame(page));
		await page.keyboard.press("ArrowRight");
	}
	expect(shown).toEqual(Array.from({ length: 30 }, (_, frame) => frame));

	// Export: the frame in the middle of each output frame interval.
	await page.getByRole("button", { name: "Export", exact: true }).click();
	const exportPanel = page.getByRole("dialog").filter({
		has: page.getByRole("heading", { name: "Export project", exact: true }),
	});
	const downloadPromise = page.waitForEvent("download");
	await exportPanel
		.getByRole("button", { name: "Export", exact: true })
		.click();
	const download = await downloadPromise;
	expect(await download.failure()).toBeNull();
	const bytes = await readFile((await download.path()) as string);
	const reds = await page.evaluate(async (base64) => {
		const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
		const url = URL.createObjectURL(new Blob([data], { type: "video/mp4" }));
		const video = document.createElement("video");
		video.muted = true;
		await new Promise<void>((resolve, reject) => {
			video.onloadeddata = () => resolve();
			video.onerror = () => reject(new Error("export failed to decode"));
			video.src = url;
		});
		const canvas = document.createElement("canvas");
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;
		const ctx = canvas.getContext("2d", { willReadFrequently: true });
		if (!ctx) throw new Error("no canvas context");
		const values: number[] = [];
		for (let frame = 0; frame < 30; frame++) {
			await new Promise<void>((resolve) => {
				video.onseeked = () => resolve();
				video.currentTime = (frame + 0.5) / 15;
			});
			ctx.drawImage(video, 0, 0);
			values.push(
				ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[0],
			);
		}
		URL.revokeObjectURL(url);
		return { values, duration: video.duration };
	}, bytes.toString("base64"));
	// 30 source frames at 15 fps = 2 s, including the last frame (D-042).
	expect(reds.duration).toBeCloseTo(2, 1);
	expect(reds.values.map(frameOf)).toEqual(
		Array.from({ length: 30 }, (_, frame) => frame),
	);
});
