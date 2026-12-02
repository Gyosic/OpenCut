import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

async function countGreen({
	page,
	png,
}: {
	page: Page;
	png: Buffer;
}): Promise<number> {
	return page.evaluate(async (base64) => {
		const bitmap = await createImageBitmap(
			await (await fetch(`data:image/png;base64,${base64}`)).blob(),
		);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		ctx.drawImage(bitmap, 0, 0);
		const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
		let count = 0;
		for (let i = 0; i < data.length; i += 4)
			if (data[i] < 60 && data[i + 1] > 200 && data[i + 2] < 60) count++;
		return count;
	}, png.toString("base64"));
}

const previewGreen = async (page: Page) =>
	countGreen({
		page,
		png: await page
			.getByTestId("preview-canvas")
			.locator("canvas")
			.screenshot(),
	});

type Drawing = { id: string; shape?: string; strokes?: number };

async function drawings(
	request: Parameters<typeof getTracks>[0]["request"],
): Promise<Drawing[]> {
	return (await getTracks({ request }))
		.flatMap((track) => track.clips)
		.filter((clip) => (clip as Drawing).shape === "freehand") as Drawing[];
}

/** Drag across the preview canvas at a height fraction. */
async function stroke({ page, y }: { page: Page; y: number }) {
	const box = await page.getByTestId("preview-canvas").boundingBox();
	if (!box) throw new Error("preview not rendered");
	const top = box.y + box.height * y;
	await page.mouse.move(box.x + box.width * 0.2, top);
	await page.mouse.down();
	for (let step = 1; step <= 12; step++)
		await page.mouse.move(box.x + box.width * (0.2 + step * 0.05), top);
	await page.mouse.up();
}

/**
 * T4.2: pen, highlighter and eraser on the preview build one drawing clip,
 * each stroke is one undo step, and the drawing renders and exports.
 */
test("freehand pen, highlighter and eraser draw on the preview and export", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "Draw", exact: true }).click();
	const toolbar = page.getByRole("toolbar", { name: "Draw" });
	await expect(toolbar).toBeVisible();
	await toolbar.getByLabel("Drawing color").fill("#00ff00");
	await toolbar.getByLabel("Size").fill("16");

	await stroke({ page, y: 0.35 });
	await expect
		.poll(async () => (await drawings(request)).map((d) => d.strokes))
		.toEqual([1]);
	await expect.poll(() => previewGreen(page)).toBeGreaterThan(500);
	const afterOne = await previewGreen(page);

	await stroke({ page, y: 0.65 });
	await expect
		.poll(async () => (await drawings(request)).map((d) => d.strokes))
		.toEqual([2]);
	await expect.poll(() => previewGreen(page)).toBeGreaterThan(afterOne * 1.6);

	await toolbar
		.getByRole("button", { name: "Highlighter", exact: true })
		.click();
	await stroke({ page, y: 0.5 });
	await expect
		.poll(async () => (await drawings(request)).map((d) => d.strokes))
		.toEqual([3]);
	await page.screenshot({ path: testInfo.outputPath("drawing.png") });

	// Each stroke is its own undo step.
	await page.keyboard.press("Control+z");
	await expect
		.poll(async () => (await drawings(request)).map((d) => d.strokes))
		.toEqual([2]);

	// The eraser removes the stroke it crosses.
	await toolbar.getByRole("button", { name: "Eraser", exact: true }).click();
	const box = await page.getByTestId("preview-canvas").boundingBox();
	if (!box) throw new Error("preview not rendered");
	await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.28);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.42, {
		steps: 6,
	});
	await page.mouse.up();
	await expect
		.poll(async () => (await drawings(request)).map((d) => d.strokes))
		.toEqual([1]);
	await expect.poll(() => previewGreen(page)).toBeLessThan(afterOne * 1.4);

	// Leaving draw mode restores normal selection; clicking the stroke selects
	// the drawing (hit-testing uses the strokes, not the whole canvas).
	await toolbar.getByRole("button", { name: "Done", exact: true }).click();
	await expect(toolbar).toBeHidden();
	await page.mouse.click(box.x + 5, box.y + 5);
	await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.65);
	const [drawing] = await drawings(request);
	await expect
		.poll(async () => {
			const selected = await bridgeTool<{ clips: Array<{ id: string }> }>({
				request,
				name: "get_selected_clips",
				input: {},
			});
			return selected.output.clips.map((clip) => clip.id);
		})
		.toEqual([drawing.id]);

	// The drawing is in the export.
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
	const frame = await page.evaluate(async (base64) => {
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
		let green = 0;
		const rows = new Set<number>();
		for (let i = 0; i < pixels.length; i += 4) {
			if (pixels[i] < 80 && pixels[i + 1] > 180 && pixels[i + 2] < 80) {
				green++;
				rows.add(Math.floor(i / 4 / canvas.width));
			}
		}
		URL.revokeObjectURL(url);
		const ys = [...rows];
		return {
			green,
			minRow: Math.min(...ys) / canvas.height,
			maxRow: Math.max(...ys) / canvas.height,
		};
	}, bytes.toString("base64"));
	expect(frame.green).toBeGreaterThan(1000);
	// Only the lower pen stroke (at 65 % height) is left.
	expect(frame.minRow).toBeGreaterThan(0.55);
	expect(frame.maxRow).toBeLessThan(0.75);
});
