import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

type Rgb = [number, number, number];

/** Count pixels close to each colour in a PNG (decoded in the page). */
async function countColors({
	page,
	png,
	colors,
}: {
	page: Page;
	png: Buffer;
	colors: Rgb[];
}): Promise<number[]> {
	return page.evaluate(
		async ({ base64, colors }) => {
			const blob = await (
				await fetch(`data:image/png;base64,${base64}`)
			).blob();
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("no 2d context");
			ctx.drawImage(bitmap, 0, 0);
			const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
			return colors.map((rgb) => {
				let count = 0;
				for (let i = 0; i < data.length; i += 4)
					if (
						Math.abs(data[i] - rgb[0]) < 40 &&
						Math.abs(data[i + 1] - rgb[1]) < 40 &&
						Math.abs(data[i + 2] - rgb[2]) < 40
					)
						count++;
				return count;
			});
		},
		{ base64: png.toString("base64"), colors },
	);
}

const RED: Rgb = [255, 0, 0];
const GREEN: Rgb = [0, 255, 0];

async function preview({ page, colors }: { page: Page; colors: Rgb[] }) {
	const canvas = page.getByTestId("preview-canvas").locator("canvas");
	await expect(canvas).toBeVisible();
	return countColors({ page, png: await canvas.screenshot(), colors });
}

/**
 * 1280×720 still: left half 12 px red/blue stripes (a 16 px mosaic mixes
 * them so no pure red survives), right half pure green (greyscale target).
 */
async function stripesPng({ page }: { page: Page }): Promise<Buffer> {
	const base64 = await page.evaluate(async () => {
		const canvas = new OffscreenCanvas(1280, 720);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		for (let x = 0; x < 640; x += 12) {
			ctx.fillStyle = (x / 12) % 2 === 0 ? "#ff0000" : "#0000ff";
			ctx.fillRect(x, 0, 12, 720);
		}
		ctx.fillStyle = "#00ff00";
		ctx.fillRect(640, 0, 640, 720);
		const blob = await canvas.convertToBlob({ type: "image/png" });
		const bytes = new Uint8Array(await blob.arrayBuffer());
		let binary = "";
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary);
	});
	return Buffer.from(base64, "base64");
}

/**
 * T4.3: canvas effects (mosaic, colour correction) change the clip in the
 * preview, undo as one step, are driven by the AI, and reach the export.
 */
test("mosaic from the panel and AI colour correction show in preview and export", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles({
			name: "stripes.png",
			mimeType: "image/png",
			buffer: await stripesPng({ page }),
		});
	const tile = page
		.locator("div.group", { has: page.locator('span[title="stripes.png"]') })
		.first();
	await expect(tile).toBeVisible();
	await tile.hover();
	await tile.locator("button").first().click();
	const clipId = async () =>
		(await getTracks({ request })).flatMap((track) => track.clips)[0]?.id as
			| string
			| undefined;
	await expect.poll(clipId).toBeTruthy();
	const id = (await clipId()) as string;

	await expect
		.poll(async () => (await preview({ page, colors: [RED] }))[0])
		.toBeGreaterThan(3000);
	const redBefore = (await preview({ page, colors: [RED] }))[0];

	await page
		.getByRole("button", { name: "Effects", exact: true })
		.first()
		.click();
	const mosaicTile = page
		.locator("div.group", { has: page.locator('span[title="Mosaic"]') })
		.first();
	await expect(mosaicTile).toBeVisible();
	// Regression (D-029): the GPU blur thumbnail used to leave the shared
	// compositor surface at thumbnail size, so the preview showed a crop or
	// the thumbnail photo until reload.
	await bridgeTool({
		request,
		name: "set_clip_properties",
		input: { clipIds: [id], opacity: 0.99 },
	});
	await expect
		.poll(async () => (await preview({ page, colors: [RED] }))[0])
		.toBeGreaterThan(redBefore * 0.9);
	await expect
		.poll(async () => (await preview({ page, colors: [RED] }))[0])
		.toBeLessThan(redBefore * 1.1);
	await page.locator(`[data-element-id="${id}"]`).click();
	await mosaicTile.hover();
	await mosaicTile.locator("button").first().click();
	await expect
		.poll(async () => (await preview({ page, colors: [RED] }))[0])
		.toBeLessThan(redBefore * 0.05);
	await page.screenshot({ path: testInfo.outputPath("mosaic.png") });

	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");

	await expect
		.poll(async () => (await preview({ page, colors: [RED] }))[0])
		.toBeGreaterThan(redBefore * 0.9);
	await page.keyboard.press("Control+Shift+z");
	await expect
		.poll(async () => (await preview({ page, colors: [RED] }))[0])
		.toBeLessThan(redBefore * 0.05);

	const result = await bridgeTool({
		request,
		name: "apply_effect",
		input: {
			clipIds: [id],
			effect: "color-correction",
			params: { saturation: -100 },
		},
	});
	expect(result.ok).toBe(true);
	await expect
		.poll(async () => (await preview({ page, colors: [GREEN] }))[0])
		.toBe(0);
	await page.screenshot({ path: testInfo.outputPath("greyscale.png") });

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
	const bytes = await (await import("node:fs/promises")).readFile(
		(await download.path()) as string,
	);

	// Decode one exported frame and check both halves.
	const frame = await page.evaluate(
		async ({ base64 }) => {
			const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const url = URL.createObjectURL(new Blob([data], { type: "video/mp4" }));
			const video = document.createElement("video");
			video.muted = true;
			await new Promise<void>((resolve, reject) => {
				video.onloadeddata = () => resolve();
				video.onerror = () => reject(new Error("export failed to decode"));
				video.src = url;
			});
			await new Promise<void>((resolve) => {
				video.onseeked = () => resolve();
				video.currentTime = 1;
			});
			const canvas = document.createElement("canvas");
			canvas.width = video.videoWidth;
			canvas.height = video.videoHeight;
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("no canvas context");
			ctx.drawImage(video, 0, 0);
			const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			let colourful = 0;
			let total = 0;
			for (let i = 0; i < pixels.length; i += 4) {
				const r = pixels[i];
				const g = pixels[i + 1];
				const b = pixels[i + 2];
				if (Math.max(r, g, b) - Math.min(r, g, b) > 40) colourful++;
				total++;
			}
			URL.revokeObjectURL(url);
			return { colourful, total, width: canvas.width };
		},
		{ base64: bytes.toString("base64") },
	);
	expect(frame.width).toBeGreaterThan(0);
	// Greyscale + mosaic: no saturated pixels anywhere in the export.
	expect(frame.colourful / frame.total).toBeLessThan(0.01);
});
