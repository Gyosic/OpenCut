import { readFile } from "node:fs/promises";
import {
	expect,
	type Page,
	type APIRequestContext,
	test,
} from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import {
	bridgeTool,
	fixture,
	getTracks,
	mainClips,
	openNewProject,
} from "./helpers";

async function importClip({ page, name }: { page: Page; name: string }) {
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture(name));
	const tile = page
		.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
		.first();
	await expect(tile).toBeVisible();
	await tile.hover();
	await tile.locator("button").first().click();
}
async function trimRight({ page, width }: { page: Page; width: number }) {
	const right = await page
		.getByRole("button", { name: "Right resize handle" })
		.boundingBox();
	if (!right) throw new Error("trim handle not rendered");
	await page.mouse.move(right.x + right.width / 2, right.y + right.height / 2);
	await page.mouse.down();
	await page.mouse.move(right.x - width / 4, right.y + right.height / 2, {
		steps: 15,
	});
	await page.mouse.up();
}

async function playhead({ request }: { request: APIRequestContext }) {
	const result = await bridgeTool<{ time: number }>({
		request,
		name: "get_current_playhead",
	});
	expect(result.ok).toBe(true);
	return result.output.time;
}

test("trim handles, undo/redo, playback pause and automatic stop", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await importClip({ page, name: "test-4s.webm" });
	await expect.poll(async () => (await mainClips({ request })).length).toBe(1);
	const [original] = await mainClips({ request });
	const clip = page.locator(`[data-element-id="${original.id}"]`);
	await clip.click();
	const box = await clip.boundingBox();
	if (!box) throw new Error("clip not rendered");
	await trimRight({ page, width: box.width });
	await expect
		.poll(async () => (await mainClips({ request }))[0].duration)
		.toBeLessThan(3.3);
	const [trimmed] = await mainClips({ request });
	expect(trimmed.duration).toBeGreaterThan(2.7);
	expect(trimmed.start).toBe(original.start);
	await page.keyboard.press("Control+z");
	await expect
		.poll(async () => (await mainClips({ request }))[0].duration)
		.toBeCloseTo(original.duration, 3);
	await page.keyboard.press("Control+Shift+z");
	await expect
		.poll(async () => (await mainClips({ request }))[0].duration)
		.toBeCloseTo(trimmed.duration, 3);
	// Left trim must advance the source offset as well as shorten the clip.
	const left = await page
		.getByRole("button", { name: "Left resize handle" })
		.boundingBox();
	if (!left) throw new Error("left trim handle not rendered");
	await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2);
	await page.mouse.down();
	await page.mouse.move(left.x + box.width / 4, left.y + left.height / 2, {
		steps: 15,
	});
	await page.mouse.up();
	await expect
		.poll(async () => (await mainClips({ request }))[0].sourceIn)
		.toBeGreaterThan(0.7);
	const [leftTrimmed] = await mainClips({ request });
	// The first main-track element stays anchored at zero (update-pipeline).
	expect(leftTrimmed.start).toBe(0);
	expect(leftTrimmed.duration + leftTrimmed.sourceIn).toBeCloseTo(
		trimmed.duration + trimmed.sourceIn,
		3,
	);
	expect(leftTrimmed.duration).toBeLessThan(trimmed.duration - 0.7);
	await page.keyboard.press("Control+z");
	await expect
		.poll(async () => (await mainClips({ request }))[0].sourceIn)
		.toBe(original.sourceIn);
	await expect
		.poll(async () => (await mainClips({ request }))[0].duration)
		.toBeCloseTo(trimmed.duration, 3);
	const ruler = await page
		.getByRole("slider", { name: "Timeline ruler" })
		.boundingBox();
	if (!ruler) throw new Error("ruler not rendered");
	await page.mouse.click(box.x + 2, ruler.y + ruler.height / 2);
	const start = await playhead({ request });
	await page.keyboard.press("Space");
	await expect.poll(() => playhead({ request })).toBeGreaterThan(start + 0.3);
	await page.keyboard.press("Space");
	const paused = await playhead({ request });
	await page.waitForTimeout(300);
	expect(await playhead({ request })).toBe(paused);
	await page.keyboard.press("Space");
	await expect.poll(() => playhead({ request })).toBeCloseTo(trimmed.end, 3);
	await page.waitForTimeout(300);
	expect(await playhead({ request })).toBeCloseTo(trimmed.end, 3);
	await page.keyboard.press("Space");
	await expect
		.poll(() => playhead({ request }))
		.toBeLessThan(trimmed.end - 0.5);
	await page.keyboard.press("Space");
});

for (const format of ["mp4", "webm"] as const) {
	test(`${format} export downloads decodable moving video${format === "webm" ? " with audio" : " without audio"}`, async ({
		page,
		request,
	}, testInfo) => {
		await openNewProject({ page, request });
		await importClip({ page, name: "test-4s.webm" });
		await expect
			.poll(async () => (await mainClips({ request })).length)
			.toBe(1);
		const [clip] = await mainClips({ request });
		const element = page.locator(`[data-element-id="${clip.id}"]`);
		await element.click();
		const box = await element.boundingBox();
		if (!box) throw new Error("clip not rendered");
		await trimRight({ page, width: box.width });
		await expect
			.poll(async () => (await mainClips({ request }))[0].duration)
			.toBeLessThan(3.3);
		// Both projects contain audio, so unchecking it in MP4 proves exclusion.
		await importClip({ page, name: "tone-3s.wav" });
		await expect
			.poll(
				async () =>
					(await getTracks({ request }))
						.filter((track) => track.role === "audio")
						.flatMap((track) => track.clips).length,
			)
			.toBe(1);
		const before = await mainClips({ request });
		await page.getByRole("button", { name: "Export", exact: true }).click();
		const exportPanel = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Export project", exact: true }),
		});
		if (format === "webm") {
			await exportPanel
				.getByRole("button", { name: "Format", exact: true })
				.click();
			await exportPanel
				.getByRole("radio", { name: "WebM (VP9) - Smaller file size" })
				.check();
		} else {
			await exportPanel
				.getByRole("button", { name: "Audio", exact: true })
				.click();
			await exportPanel
				.getByRole("checkbox", { name: "Include audio in export" })
				.uncheck();
		}
		const downloadPromise = page.waitForEvent("download");
		await exportPanel
			.getByRole("button", { name: "Export", exact: true })
			.click();
		const download = await downloadPromise;
		expect(await download.failure()).toBeNull();
		expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
		const path = testInfo.outputPath(`export.${format}`);
		await download.saveAs(path);
		const bytes = await readFile(path);
		expect(bytes.length).toBeGreaterThan(1000);
		const input = new Input({
			source: new BufferSource(bytes),
			formats: ALL_FORMATS,
		});
		try {
			expect(await input.computeDuration()).toBeCloseTo(
				Math.max(3, before[0].end),
				1,
			);
			const video = await input.getPrimaryVideoTrack();
			expect(video).not.toBeNull();
			expect(video?.codec).toBe(format === "webm" ? "vp9" : "avc");
			expect(video?.displayWidth).toBe(320);
			expect(video?.displayHeight).toBe(240);
			const audio = await input.getPrimaryAudioTrack();
			if (format === "webm") expect(audio?.codec).toBe("opus");
			else expect(audio).toBeNull();
		} finally {
			input.dispose();
		}
		// Decode the downloaded file independently of the editor renderer.
		const decoded = await page.evaluate(
			async ({ base64, format }) => {
				const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
				const url = URL.createObjectURL(
					new Blob([bytes], { type: `video/${format}` }),
				);
				const video = document.createElement("video");
				video.muted = true;
				try {
					await new Promise<void>((resolve, reject) => {
						video.onloadeddata = () => resolve();
						video.onerror = () => reject(new Error("export failed to decode"));
						video.src = url;
					});
					const canvas = document.createElement("canvas");
					canvas.width = 1;
					canvas.height = 1;
					const ctx = canvas.getContext("2d");
					if (!ctx) throw new Error("no canvas context");
					const frames: number[][] = [];
					for (const time of [0.5, 2.5]) {
						await new Promise<void>((resolve) => {
							video.onseeked = () => resolve();
							video.currentTime = time;
						});
						ctx.drawImage(video, 0, 0, 1, 1);
						frames.push(Array.from(ctx.getImageData(0, 0, 1, 1).data));
					}
					let rms: number | null = null;
					if (format === "webm") {
						const context = new AudioContext();
						try {
							const audio = await context.decodeAudioData(
								bytes.buffer.slice(0),
							);
							const samples = audio
								.getChannelData(0)
								.slice(0, audio.sampleRate);
							rms = Math.sqrt(
								samples.reduce((sum, value) => sum + value * value, 0) /
									samples.length,
							);
						} finally {
							await context.close();
						}
					}
					return {
						rms,
						width: video.videoWidth,
						height: video.videoHeight,
						frames,
					};
				} finally {
					video.removeAttribute("src");
					video.load();
					URL.revokeObjectURL(url);
				}
			},
			{ base64: bytes.toString("base64"), format },
		);
		if (format === "webm") expect(decoded.rms).toBeGreaterThan(0.05);
		expect(decoded.width).toBe(320);
		expect(decoded.height).toBe(240);
		for (const frame of decoded.frames)
			expect(Math.max(...frame.slice(0, 3))).toBeGreaterThan(30);
		expect(decoded.frames[0]).not.toEqual(decoded.frames[1]);
		expect(await mainClips({ request })).toEqual(before);
	});
}
