import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
	bridgeTool,
	fixture,
	getTracks,
	openNewProject,
	projectIdFromUrl,
	waitForBridge,
} from "./helpers";

type State = {
	projectId: string;
	name: string;
	canvas: { width: number; height: number };
	durationSeconds: number;
};
const state = async (request: Parameters<typeof getTracks>[0]["request"]) =>
	(await bridgeTool<State>({ request, name: "get_project_state" })).output;

/**
 * T5.6: a vertical short is made as a copy (original untouched) from the
 * highlight suggestions, reframed over a blurred background, and the export
 * matches the preview size and look.
 */
test("a short copy keeps highlights in 9:16 and leaves the original alone", async ({
	page,
	request,
}) => {
	test.setTimeout(180_000);
	const originalId = await openNewProject({ page, request });
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("test-4s.webm"));
	const tile = page
		.locator("div.group", { has: page.locator('span[title="test-4s.webm"]') })
		.first();
	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
		)
		.toBe(1);
	const [video] = (await getTracks({ request })).flatMap(
		(track) => track.clips,
	) as Array<{ id: string }>;
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "Step one", start: 1, duration: 1 },
	});
	await bridgeTool({
		request,
		name: "save_visual_descriptions",
		input: {
			clipId: video.id,
			model: "e2e-model",
			segments: [
				{
					sourceStart: 1,
					sourceEnd: 2.5,
					text: "Opens the settings",
					confidence: 0.9,
				},
			],
		},
	});
	const before = await state(request);

	await page.getByRole("button", { name: "Captions", exact: true }).click();
	const suggestions = page.getByTestId("edit-suggestions");
	await suggestions.getByText("Edit suggestions", { exact: true }).click();
	await suggestions.getByRole("checkbox", { name: "Find silences" }).uncheck();
	await suggestions
		.getByLabel("Keep scenes about (searches visual descriptions)")
		.fill("settings");
	await suggestions
		.getByRole("button", { name: "Find suggestions", exact: true })
		.click();
	await expect(suggestions.getByTestId("suggestions-status")).toHaveText(
		"1 suggestions",
	);

	const shorts = page.getByTestId("shorts");
	await shorts.getByText("Make a short", { exact: true }).click();
	await shorts.getByRole("checkbox", { name: /Keep only highlights/ }).check();
	await shorts
		.getByRole("button", { name: "Create short copy", exact: true })
		.click();
	await expect(page).not.toHaveURL(new RegExp(originalId));
	const copyId = projectIdFromUrl({ page });
	await waitForBridge({ request, projectId: copyId });
	await expect
		.poll(async () => (await state(request)).canvas)
		.toEqual({ width: 1080, height: 1920 });
	const short = await state(request);
	expect(short.durationSeconds).toBeCloseTo(1.5, 1);
	expect(short.name).toContain("(Short)");
	const texts = (await getTracks({ request }))
		.flatMap(
			(track) =>
				track.clips as Array<{ type: string; text?: string; start: number }>,
		)
		.filter((clip) => clip.type === "text");
	// "Step one" (1–2 s) now starts with the kept scene at 0 s.
	expect(texts.map((clip) => [clip.text, clip.start])).toEqual([
		["Step one", 0],
	]);
	// Preview shows the same blurred background as the export.
	const previewTopLit = async () => {
		const png = await page
			.getByTestId("preview-canvas")
			.locator("canvas")
			.screenshot();
		return page.evaluate(async (base64) => {
			const blob = await (
				await fetch(`data:image/png;base64,${base64}`)
			).blob();
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("no 2d context");
			ctx.drawImage(bitmap, 0, 0);
			const band = ctx.getImageData(
				0,
				Math.round(bitmap.height * 0.05),
				bitmap.width,
				4,
			).data;
			let lit = 0;
			for (let i = 0; i < band.length; i += 4)
				if (band[i] + band[i + 1] + band[i + 2] > 60) lit++;
			return lit / (band.length / 4);
		}, png.toString("base64"));
	};
	await expect.poll(previewTopLit, { timeout: 15_000 }).toBeGreaterThan(0.5);
	await page.screenshot({ path: test.info().outputPath("short.png") });

	// Export: 9:16 frames, blurred video above and below the letterboxed picture.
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
			video.currentTime = 0.5;
		});
		const canvas = document.createElement("canvas");
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas context");
		ctx.drawImage(video, 0, 0);
		const band = ctx.getImageData(
			0,
			Math.round(canvas.height * 0.05),
			canvas.width,
			4,
		).data;
		let lit = 0;
		for (let i = 0; i < band.length; i += 4)
			if (band[i] + band[i + 1] + band[i + 2] > 60) lit++;
		URL.revokeObjectURL(url);
		return {
			width: video.videoWidth,
			height: video.videoHeight,
			topLit: lit / (band.length / 4),
		};
	}, bytes.toString("base64"));
	expect(frame.height / frame.width).toBeCloseTo(1920 / 1080, 2);
	// Top band is the blurred copy, not black.
	expect(frame.topLit).toBeGreaterThan(0.5);
	await page.keyboard.press("Escape");

	// The original project is unchanged.
	await page.goto(`/editor/${originalId}`);
	await waitForBridge({ request, projectId: originalId });
	expect(await state(request)).toMatchObject({
		canvas: before.canvas,
		durationSeconds: before.durationSeconds,
		name: before.name,
	});
});
