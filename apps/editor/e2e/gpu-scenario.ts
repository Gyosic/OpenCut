import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

/** Mean red and blue around a horizontal position (0–1) of an image. */
async function sampleColumn(page: Page, png: Buffer, at: number) {
	return page.evaluate(
		async ({ base64, at }) => {
			const blob = await (
				await fetch(`data:image/png;base64,${base64}`)
			).blob();
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("no 2d context");
			ctx.drawImage(bitmap, 0, 0);
			const [r, , b] = ctx.getImageData(
				Math.round(bitmap.width * at),
				Math.round(bitmap.height / 2),
				1,
				1,
			).data;
			return { r, b };
		},
		{ base64: png.toString("base64"), at },
	);
}

const previewPng = (page: Page) =>
	page.getByTestId("preview-canvas").locator("canvas").screenshot();

/** Hides WebGPU and WebGL from the page: the editor sees no GPU at all. */
export async function hideGpu(page: Page) {
	await page.addInitScript(() => {
		Object.defineProperty(Navigator.prototype, "gpu", {
			get: () => undefined,
		});
		const block = <T extends { getContext: (...args: never[]) => unknown }>(
			proto: T,
		) => {
			const original = proto.getContext;
			proto.getContext = function (
				this: unknown,
				type: string,
				...rest: unknown[]
			) {
				if (type.startsWith("webgl") || type === "webgpu") return null;
				return (original as (...args: unknown[]) => unknown).call(
					this,
					type,
					...rest,
				);
			} as T["getContext"];
		};
		block(HTMLCanvasElement.prototype);
		block(OffscreenCanvas.prototype);
	});
}

/**
 * One pass over the GPU-dependent parts of the editor (T6.6, D-046): open a
 * project, check which renderer is in use, preview a 1440p red/blue clip,
 * blur it through the AI tool and export an MP4. Returns the decoded export
 * pixels and how long the export took.
 */
export async function gpuScenario({
	page,
	request,
	blockGpu = false,
	backend,
	software,
}: {
	page: Page;
	request: Parameters<typeof getTracks>[0]["request"];
	/** Hide WebGPU and WebGL from the page (the no-GPU case). */
	blockGpu?: boolean;
	backend: "webgpu" | "webgl2" | "canvas2d";
	/** Whether the toolbar should flag software rendering. */
	software: boolean;
}) {
	if (blockGpu) await hideGpu(page);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(String(error)));
	await openNewProject({ page, request });
	await expect
		.poll(() => page.evaluate(() => window.__opencutRenderer?.backend))
		.toBe(backend);
	await expect(page.getByTestId("gpu-fallback-banner")).toHaveCount(
		backend === "canvas2d" ? 1 : 0,
	);
	await expect(page.getByTestId("software-rendering")).toHaveCount(
		software ? 1 : 0,
	);
	const renderer = await page.evaluate(() => window.__opencutRenderer);

	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("large-1440p-1s.webm"));
	const tile = page
		.locator("div.group", {
			has: page.locator('span[title="large-1440p-1s.webm"]'),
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
	const [clip] = (await getTracks({ request })).flatMap(
		(track) => track.clips as Array<{ id: string }>,
	);
	// Sharp: red left of the middle, blue right of it.
	await expect
		.poll(async () => sampleColumn(page, await previewPng(page), 0.47), {
			timeout: 15_000,
		})
		.toMatchObject({ r: expect.any(Number) });
	const sharp = await sampleColumn(page, await previewPng(page), 0.495);
	expect(sharp.r).toBeGreaterThan(150);
	expect(sharp.b).toBeLessThan(90);

	// Blur (a GPU shader on the normal path) is drawn as a Canvas 2D filter.
	const result = await bridgeTool({
		request,
		name: "apply_effect",
		input: {
			clipIds: [clip.id],
			effect: "blur",
			params: { intensity: 60 },
		},
	});
	expect(result.ok).toBe(true);
	await expect
		.poll(
			async () => (await sampleColumn(page, await previewPng(page), 0.495)).b,
			{
				timeout: 15_000,
			},
		)
		.toBeGreaterThan(60);

	await page.getByRole("button", { name: "Export", exact: true }).click();
	const panel = page.getByRole("dialog").filter({
		has: page.getByRole("heading", { name: "Export project", exact: true }),
	});
	const download = page.waitForEvent("download", { timeout: 120_000 });
	await panel.getByRole("button", { name: "Export", exact: true }).click();
	const started = Date.now();
	const file = await download;
	const exportMs = Date.now() - started;
	expect(await file.failure()).toBeNull();
	const bytes = await readFile((await file.path()) as string);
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
			video.currentTime = 0.5;
		});
		const canvas = document.createElement("canvas");
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		ctx.drawImage(video, 0, 0);
		const at = (x: number) => [
			...ctx.getImageData(Math.round(canvas.width * x), canvas.height / 2, 1, 1)
				.data,
		];
		return { left: at(0.1), right: at(0.9), middle: at(0.495) };
	}, bytes.toString("base64"));
	expect(frame.left[0]).toBeGreaterThan(150);
	expect(frame.right[2]).toBeGreaterThan(150);
	// Blurred in the export too.
	expect(frame.middle[2]).toBeGreaterThan(60);
	expect(errors).toEqual([]);
	return { frame, exportMs, renderer };
}
