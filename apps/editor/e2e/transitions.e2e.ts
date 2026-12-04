import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

type Rgb = [number, number, number];

async function solidPng({ page, color }: { page: Page; color: string }) {
	const base64 = await page.evaluate(async (fill) => {
		const canvas = new OffscreenCanvas(1280, 720);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		ctx.fillStyle = fill;
		ctx.fillRect(0, 0, 1280, 720);
		const bytes = new Uint8Array(
			await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer(),
		);
		let binary = "";
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary);
	}, color);
	return Buffer.from(base64, "base64");
}

async function importImage({
	page,
	name,
	color,
}: {
	page: Page;
	name: string;
	color: string;
}) {
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles({
			name,
			mimeType: "image/png",
			buffer: await solidPng({ page, color }),
		});
	const tile = page
		.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
		.first();
	await expect(tile).toBeVisible();
	await tile.hover();
	await tile.locator("button").first().click();
}

/** Centre pixel of the preview canvas. */
async function previewCentre({ page }: { page: Page }): Promise<Rgb> {
	const png = await page
		.getByTestId("preview-canvas")
		.locator("canvas")
		.screenshot();
	return page.evaluate(async (base64) => {
		const bitmap = await createImageBitmap(
			await (await fetch(`data:image/png;base64,${base64}`)).blob(),
		);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		ctx.drawImage(bitmap, 0, 0);
		const data = ctx.getImageData(
			Math.floor(bitmap.width / 2),
			Math.floor(bitmap.height / 2),
			1,
			1,
		).data;
		return [data[0], data[1], data[2]] as [number, number, number];
	}, png.toString("base64"));
}

const near = (actual: Rgb, expected: Rgb, tolerance = 30) =>
	actual.every(
		(value, index) => Math.abs(value - expected[index]) <= tolerance,
	);

/** Red→blue blend at weight `a` of blue (alpha over an opaque red). */
const crossfade = (a: number): Rgb => [255 * (1 - a), 0, 255 * a];

type Clip = { id: string; name: string; start: number; end: number };

/**
 * T4.4: a crossfade/dip between two touching clips shows in the preview at
 * the right blend, keeps clip timing, undoes, and reaches the export.
 */
test("crossfade and dip transitions blend in the preview and the export", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	await importImage({ page, name: "red.png", color: "#ff0000" });
	await expect
		.poll(async () => (await getTracks({ request }))[0]?.clips.length)
		.toBe(1);
	await importImage({ page, name: "blue.png", color: "#0000ff" });
	const clips = async () =>
		(await getTracks({ request })).flatMap(
			(track) => track.clips,
		) as unknown as Clip[];
	await expect.poll(async () => (await clips()).length).toBe(2);
	const byName = async (name: string) =>
		(await clips()).find((clip) => clip.name === name) as Clip;
	// Put blue right after red on the same track.
	const red = await byName("red.png");
	let blue = await byName("blue.png");
	if (blue.start !== red.end) {
		const tracks = await getTracks({ request });
		const redTrack = tracks.find((track) =>
			track.clips.some((clip) => clip.id === red.id),
		);
		const moved = await bridgeTool({
			request,
			name: "move_clip",
			input: { clipId: blue.id, start: red.end, trackId: redTrack?.id },
		});
		expect(moved.ok).toBe(true);
		blue = await byName("blue.png");
	}
	const cut = (await byName("red.png")).end;
	expect(blue.start).toBeCloseTo(cut, 3);

	// Panel: select the blue clip and pick Crossfade.
	await page.locator(`[data-element-id="${blue.id}"]`).click();
	await page.getByRole("button", { name: "Transitions", exact: true }).click();
	await page.getByRole("button", { name: "Crossfade", exact: true }).click();
	await expect
		.poll(
			async () =>
				((await byName("blue.png")) as Clip & { transitionIn?: unknown })
					.transitionIn,
		)
		.toEqual({ type: "crossfade", duration: 0.5 });
	await expect(
		page.locator(
			`[data-element-id="${blue.id}"] [data-transition="crossfade"]`,
		),
	).toBeVisible();

	// AI lengthens it to 2 s.
	const result = await bridgeTool({
		request,
		name: "set_transition",
		input: { clipIds: [blue.id], type: "crossfade", duration: 2 },
	});
	expect(result.ok).toBe(true);

	// Seek half a second into the crossfade by clicking the ruler.
	const box = await page
		.locator(`[data-element-id="${blue.id}"]`)
		.boundingBox();
	const ruler = await page
		.getByRole("slider", { name: "Timeline ruler" })
		.boundingBox();
	if (!box || !ruler) throw new Error("timeline not rendered");
	const blueDuration = blue.end - blue.start;
	await page.mouse.click(
		box.x + (box.width * 0.5) / blueDuration,
		ruler.y + ruler.height / 2,
	);
	const playhead = await bridgeTool<{ time: number }>({
		request,
		name: "get_current_playhead",
		input: {},
	});
	const at = playhead.output.time;
	expect(at).toBeGreaterThan(cut + 0.1);
	expect(at).toBeLessThan(cut + 1.9);
	const weight = (at - cut) / 2;
	await expect
		.poll(async () => near(await previewCentre({ page }), crossfade(weight)))
		.toBe(true);
	await page.screenshot({ path: testInfo.outputPath("crossfade.png") });

	// One undo removes the AI change (back to 0.5 s: past it, pure blue).
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	if (at - cut > 0.6) {
		await expect
			.poll(async () => near(await previewCentre({ page }), [0, 0, 255]))
			.toBe(true);
	}
	await page.keyboard.press("Control+Shift+z");
	await expect
		.poll(async () => near(await previewCentre({ page }), crossfade(weight)))
		.toBe(true);

	// Export and decode frames around the cut.
	const exportFrames = async (times: number[]) => {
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
		await page.keyboard.press("Escape");
		return page.evaluate(
			async ({ base64, times }) => {
				const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
				const url = URL.createObjectURL(
					new Blob([data], { type: "video/mp4" }),
				);
				const video = document.createElement("video");
				video.muted = true;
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
				const out: Array<[number, number, number]> = [];
				for (const time of times) {
					await new Promise<void>((resolve) => {
						video.onseeked = () => resolve();
						video.currentTime = time;
					});
					ctx.drawImage(
						video,
						video.videoWidth / 2,
						video.videoHeight / 2,
						1,
						1,
						0,
						0,
						1,
						1,
					);
					const pixel = ctx.getImageData(0, 0, 1, 1).data;
					out.push([pixel[0], pixel[1], pixel[2]]);
				}
				URL.revokeObjectURL(url);
				return { out, duration: video.duration };
			},
			{ base64: bytes.toString("base64"), times },
		);
	};

	const crossfaded = await exportFrames([cut - 0.5, cut + 1, cut + 2.5]);
	// Clip timing is unchanged by the transition.
	expect(crossfaded.duration).toBeCloseTo(blue.end, 0);
	expect(near(crossfaded.out[0], [255, 0, 0], 40)).toBe(true);
	expect(near(crossfaded.out[1], crossfade(0.5), 45)).toBe(true);
	expect(near(crossfaded.out[2], [0, 0, 255], 40)).toBe(true);

	// Dip: red fades to black before the cut, blue fades up after it.
	await bridgeTool({
		request,
		name: "set_transition",
		input: { clipIds: [blue.id], type: "dip", duration: 2 },
	});
	const dipped = await exportFrames([cut - 0.5, cut + 0.5, cut + 1.5]);
	expect(near(dipped.out[0], [128, 0, 0], 40)).toBe(true);
	expect(near(dipped.out[1], [0, 0, 128], 40)).toBe(true);
	expect(near(dipped.out[2], [0, 0, 255], 40)).toBe(true);
});
