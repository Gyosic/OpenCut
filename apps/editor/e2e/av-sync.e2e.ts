import { readFile, writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

/** Flash frames of fixtures/av-sync-1080p60.webm (see make-av-sync.ts). */
const FLASHES = [60, 150, 210].map((frame) => frame / 60);
const FRAME = 1 / 60;

async function importAndAdd(page: Page, path: string) {
	const name = path.split("/").pop() as string;
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(path);
	const tile = page
		.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
		.first();
	await expect(tile).toBeVisible({ timeout: 60_000 });
	await tile.hover();
	await tile.locator("button").first().click();
}

async function exportProject(page: Page, format: "MP4" | "WebM") {
	await page
		.getByRole("button", { name: "Export", exact: true })
		.click({ timeout: 10_000 });
	const panel = page.getByRole("dialog").filter({
		has: page.getByRole("heading", { name: "Export project", exact: true }),
	});
	// A sticky section header covers the radio once scrolled into view, so
	// select it from the keyboard.
	const radio = panel.getByRole("radio", { name: new RegExp(`^${format} `) });
	await radio.focus();
	await page.keyboard.press("Space");
	await expect(radio).toHaveAttribute("aria-checked", "true");
	const download = page.waitForEvent("download", { timeout: 180_000 });
	await panel
		.getByRole("button", { name: "Export", exact: true })
		.click({ timeout: 10_000 });
	const file = await download;
	expect(await file.failure()).toBeNull();
	await page.keyboard.press("Escape");
	return readFile((await file.path()) as string);
}

/**
 * Decodes a file in the page: frame size, times of white frames (seeking
 * frame by frame) and onsets of beeps in the decoded audio.
 */
async function analyze(page: Page, bytes: Buffer, mime: string) {
	return page.evaluate(
		async ({ base64, mime }) => {
			const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const url = URL.createObjectURL(new Blob([data], { type: mime }));
			const video = document.createElement("video");
			video.muted = true;
			await new Promise<void>((resolve, reject) => {
				video.onloadeddata = () => resolve();
				video.onerror = () => reject(new Error("video failed to decode"));
				video.src = url;
			});
			const canvas = document.createElement("canvas");
			canvas.width = 16;
			canvas.height = 9;
			const ctx = canvas.getContext("2d", { willReadFrequently: true });
			if (!ctx) throw new Error("no 2d context");
			const flashes: number[] = [];
			const frames = Math.round(video.duration * 60);
			for (let frame = 0; frame < frames; frame++) {
				await new Promise<void>((resolve) => {
					video.onseeked = () => resolve();
					video.currentTime = (frame + 0.5) / 60;
				});
				ctx.drawImage(video, 0, 0, 16, 9);
				const pixel = ctx.getImageData(8, 4, 1, 1).data;
				if (pixel[0] + pixel[1] + pixel[2] > 384) flashes.push(frame / 60);
			}
			const audio = await new AudioContext().decodeAudioData(data.buffer);
			const samples = audio.getChannelData(0);
			const beeps: number[] = [];
			let quietUntil = 0;
			for (let i = 0; i < samples.length; i++) {
				if (Math.abs(samples[i]) < 0.1) continue;
				if (i >= quietUntil) beeps.push(i / audio.sampleRate);
				quietUntil = i + audio.sampleRate * 0.2;
			}
			URL.revokeObjectURL(url);
			return {
				width: video.videoWidth,
				height: video.videoHeight,
				duration: video.duration,
				flashes,
				beeps,
			};
		},
		{ base64: bytes.toString("base64"), mime },
	);
}

function expectInSync(result: Awaited<ReturnType<typeof analyze>>) {
	console.log("AVSYNC", JSON.stringify(result));
	expect(result.flashes).toHaveLength(FLASHES.length);
	expect(result.beeps).toHaveLength(FLASHES.length);
	result.flashes.forEach((time, index) => {
		expect(Math.abs(time - FLASHES[index])).toBeLessThan(FRAME / 2);
		// Audio within one frame of its picture.
		expect(Math.abs(result.beeps[index] - time)).toBeLessThanOrEqual(FRAME);
	});
}

/**
 * T6.5: picture and sound stay together through a 1080p60 MP4 (H.264/AAC)
 * export, a WebM (VP9/Opus) export, and an MP4 imported back and exported.
 */
test("A/V sync through 1080p60 MP4 and WebM export and MP4 re-import", async ({
	page,
	request,
}) => {
	test.setTimeout(480_000);
	await openNewProject({ page, request });
	await importAndAdd(page, fixture("av-sync-1080p60.webm"));
	await importAndAdd(page, fixture("av-sync-beeps.wav"));
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
		)
		.toBe(2);
	const state = (
		await bridgeTool<{
			fps: number;
			canvas: { width: number; height: number };
		}>({ request, name: "get_project_state" })
	).output;
	expect(state.fps).toBe(60);
	expect(state.canvas).toEqual({ width: 1920, height: 1080 });

	const mp4 = await exportProject(page, "MP4");
	const mp4Result = await analyze(page, mp4, "video/mp4");
	expect([mp4Result.width, mp4Result.height]).toEqual([1920, 1080]);
	expectInSync(mp4Result);

	const webm = await exportProject(page, "WebM");
	expectInSync(await analyze(page, webm, "video/webm"));

	// H.264/AAC import: the exported MP4 as a source in a new project.
	const source = test.info().outputPath("av-sync-export.mp4");
	await writeFile(source, mp4);
	await openNewProject({ page, request });
	await importAndAdd(page, source);
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
		)
		.toBe(1);
	const media = (
		await bridgeTool<
			Array<{ width: number; height: number; fps: number; hasAudio: boolean }>
		>({ request, name: "get_media_assets" })
	).output;
	console.log("MEDIA", JSON.stringify(media));
	const again = await exportProject(page, "MP4");
	expectInSync(await analyze(page, again, "video/mp4"));
});
