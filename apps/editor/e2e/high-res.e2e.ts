import { readFile, writeFile } from "node:fs/promises";
import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

/**
 * T6.5: a 4K (3840x2160) PNG imports, previews and exports as a 4K MP4
 * (H.264) with the picture intact. Export time is logged for PERFORMANCE.md.
 */
test("4K image import and 4K MP4 export", async ({ page, request }) => {
	test.setTimeout(300_000);
	const canvas = createCanvas(3840, 2160);
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "rgb(30, 200, 60)";
	ctx.fillRect(0, 0, 1920, 2160);
	ctx.fillStyle = "rgb(200, 30, 200)";
	ctx.fillRect(1920, 0, 1920, 2160);
	const png = test.info().outputPath("still-4k.png");
	await writeFile(png, canvas.toBuffer("image/png"));

	await openNewProject({ page, request });
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(png);
	const tile = page
		.locator("div.group", { has: page.locator('span[title="still-4k.png"]') })
		.first();
	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
		)
		.toBe(1);
	const media = (
		await bridgeTool<{ assets: Array<{ width: number; height: number }> }>({
			request,
			name: "get_media_assets",
		})
	).output.assets;
	expect(media[0]).toMatchObject({ width: 3840, height: 2160 });
	// One second is enough for the encoder check.
	await bridgeTool({
		request,
		name: "remove_time_range",
		input: { start: 1, end: 60 },
	});

	// Canvas 3840x2160 from the Settings panel (custom size).
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByText("Custom", { exact: true }).click();
	for (const [label, value] of [
		["Canvas width", "3840"],
		["Canvas height", "2160"],
	]) {
		const input = page.getByLabel(label, { exact: true });
		await input.fill(value);
		await input.press("Enter");
	}
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<{ canvas: { width: number; height: number } }>({
						request,
						name: "get_project_state",
					})
				).output.canvas,
		)
		.toEqual({ width: 3840, height: 2160 });

	await page.getByRole("button", { name: "Export", exact: true }).click();
	const panel = page.getByRole("dialog").filter({
		has: page.getByRole("heading", { name: "Export project", exact: true }),
	});
	const started = Date.now();
	const download = page.waitForEvent("download", { timeout: 240_000 });
	await panel.getByRole("button", { name: "Export", exact: true }).click();
	const file = await download;
	expect(await file.failure()).toBeNull();
	console.log("EXPORT4K_MS", Date.now() - started);
	const bytes = await readFile((await file.path()) as string);

	const frame = await page.evaluate(async (base64) => {
		const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
		const url = URL.createObjectURL(new Blob([data], { type: "video/mp4" }));
		const video = document.createElement("video");
		video.muted = true;
		await new Promise<void>((resolve, reject) => {
			video.onloadeddata = () => resolve();
			video.onerror = () => reject(new Error("4K export failed to decode"));
			video.src = url;
		});
		await new Promise<void>((resolve) => {
			video.onseeked = () => resolve();
			video.currentTime = 0.5;
		});
		const canvas = document.createElement("canvas");
		canvas.width = 64;
		canvas.height = 36;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		ctx.drawImage(video, 0, 0, 64, 36);
		const left = [...ctx.getImageData(16, 18, 1, 1).data];
		const right = [...ctx.getImageData(48, 18, 1, 1).data];
		URL.revokeObjectURL(url);
		return {
			width: video.videoWidth,
			height: video.videoHeight,
			duration: video.duration,
			left,
			right,
		};
	}, bytes.toString("base64"));
	console.log("FRAME4K", JSON.stringify(frame));
	expect([frame.width, frame.height]).toEqual([3840, 2160]);
	expect(frame.duration).toBeCloseTo(1, 1);
	expect(frame.left[1]).toBeGreaterThan(150);
	expect(frame.left[0]).toBeLessThan(90);
	expect(frame.right[0]).toBeGreaterThan(150);
	expect(frame.right[1]).toBeLessThan(90);
});
