import { expect, test } from "@playwright/test";
import {
	bridgeTool,
	dismissDialogs,
	fixture,
	getTracks,
	mainClips,
	openNewProject,
	waitForBridge,
} from "./helpers";

/**
 * The manual (UI) editing path: import → add to timeline → seek → split (S)
 * → delete (Delete) → undo (Ctrl+Z) → reload. State is read back through the
 * bridge read tools, i.e. from the live EditorCore.
 */
test("import, add, split, delete, undo and persist after reload", async ({
	page,
	request,
}) => {
	const projectId = await openNewProject({ page, request });

	// Import through the assets panel file input.
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("test-4s.webm"));
	await expect
		.poll(async () => {
			const assets = await bridgeTool<{ assets: unknown[] }>({
				request,
				name: "get_media_assets",
			});
			return assets.output.assets.length;
		})
		.toBe(1);

	// Add to timeline with the tile's "+" button.
	const tile = page
		.locator("div.group", { has: page.locator('span[title="test-4s.webm"]') })
		.first();
	await tile.hover();
	await tile.locator("button").first().click();

	await expect.poll(async () => (await mainClips({ request })).length).toBe(1);
	const [clip] = await mainClips({ request });
	expect(clip.type).toBe("video");
	expect(clip.start).toBe(0);
	expect(clip.duration).toBeCloseTo(4, 1);

	// Seek to the middle of the clip by clicking the ruler above it.
	const clipBox = await page
		.locator(`[data-element-id="${clip.id}"]`)
		.boundingBox();
	const rulerBox = await page
		.getByRole("slider", { name: "Timeline ruler" })
		.boundingBox();
	if (!clipBox || !rulerBox) throw new Error("timeline not rendered");
	await page.mouse.click(
		clipBox.x + clipBox.width / 2,
		rulerBox.y + rulerBox.height / 2,
	);
	const playhead = await bridgeTool<{ time: number }>({
		request,
		name: "get_current_playhead",
	});
	const playheadSeconds = playhead.output.time;
	expect(playheadSeconds).toBeGreaterThan(0.5);
	expect(playheadSeconds).toBeLessThan(3.5);

	// Select the clip and split with S.
	await page.locator(`[data-element-id="${clip.id}"]`).click();
	await page.keyboard.press("s");
	await expect.poll(async () => (await mainClips({ request })).length).toBe(2);
	const [left, right] = await mainClips({ request });
	expect(left.end).toBeCloseTo(right.start, 3);
	expect(left.end).toBeCloseTo(playheadSeconds, 1);

	// Delete the right part.
	await page.locator(`[data-element-id="${right.id}"]`).click();
	await page.keyboard.press("Delete");
	await expect.poll(async () => (await mainClips({ request })).length).toBe(1);

	// Undo brings it back, then delete again.
	await page.keyboard.press("Control+z");
	await expect.poll(async () => (await mainClips({ request })).length).toBe(2);
	await page.keyboard.press("Control+Shift+z");
	await expect.poll(async () => (await mainClips({ request })).length).toBe(1);
	const [remaining] = await mainClips({ request });

	// Persistence: the debounced save lands in IndexedDB, then reload.
	await page.waitForTimeout(2_000);
	await page.reload();
	await waitForBridge({ request, projectId });
	await dismissDialogs({ page });
	const afterReload = await mainClips({ request });
	expect(afterReload).toHaveLength(1);
	expect(afterReload[0].start).toBeCloseTo(remaining.start, 3);
	expect(afterReload[0].end).toBeCloseTo(remaining.end, 3);
	await expect(
		page.locator(`[data-element-id="${afterReload[0].id}"]`),
	).toBeVisible();
});

test("audio import adds a clip on an audio track", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("tone-3s.wav"));
	await expect
		.poll(async () => {
			const assets = await bridgeTool<{ assets: Array<{ type: string }> }>({
				request,
				name: "get_media_assets",
			});
			return assets.output.assets.map((asset) => asset.type);
		})
		.toEqual(["audio"]);

	const tile = page
		.locator("div.group", { has: page.locator('span[title="tone-3s.wav"]') })
		.first();
	await tile.hover();
	await tile.locator("button").first().click();

	await expect
		.poll(async () => {
			const tracks = await getTracks({ request });
			const audio = tracks.find((track) => track.role === "audio");
			return audio?.clips.map((clip) => Math.round(clip.duration)) ?? [];
		})
		.toEqual([3]);
});
