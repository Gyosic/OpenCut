import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

type Clip = { id: string; name: string; start: number; end: number };
async function audioClips(
	request: Parameters<typeof getTracks>[0]["request"],
): Promise<Clip[]> {
	return (await getTracks({ request }))
		.filter((track) => track.role === "audio")
		.flatMap((track) => track.clips) as Clip[];
}

/**
 * T4.6: built-in effects are generated on the device, added from the panel
 * or by the AI as ordinary audio clips, undo in one step and are in the
 * exported audio.
 */
test("built-in sound effects are added from the panel and the AI and play in the export", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "Sounds", exact: true }).click();
	const list = page.getByTestId("built-in-sounds");
	await expect(list).toBeVisible();
	await page.getByLabel("Search effects", { exact: true }).fill("ding");
	await expect(
		list.getByRole("button", { name: "Preview Ding", exact: true }),
	).toBeVisible();
	await expect(
		list.getByRole("button", { name: "Preview Whoosh", exact: true }),
	).toBeHidden();
	// Preview plays the generated WAV in the browser.
	await list.getByRole("button", { name: "Preview Ding", exact: true }).click();

	await list.getByRole("button", { name: "Add Ding", exact: true }).click();
	await expect
		.poll(async () => (await audioClips(request)).map((clip) => clip.name))
		.toEqual(["Ding"]);
	const assets = await bridgeTool<{ assets: Array<{ name: string }> }>({
		request,
		name: "get_media_assets",
		input: {},
	});
	expect(assets.output.assets.map((asset) => asset.name)).toContain(
		"SFX Ding.wav",
	);

	// One undo removes the clip and its library entry.
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect.poll(async () => (await audioClips(request)).length).toBe(0);
	await page.keyboard.press("Control+Shift+z");
	await expect.poll(async () => (await audioClips(request)).length).toBe(1);

	const added = await bridgeTool<Clip>({
		request,
		name: "add_sound_effect",
		input: { effectId: "beep", start: 2 },
	});
	expect(added).toMatchObject({ ok: true, output: { name: "Censor beep" } });
	expect(added.output.start).toBeCloseTo(2, 2);
	await page.screenshot({ path: testInfo.outputPath("sound-effects.png") });

	await page.getByRole("button", { name: "Export", exact: true }).click();
	const exportPanel = page.getByRole("dialog").filter({
		has: page.getByRole("heading", { name: "Export project", exact: true }),
	});
	await exportPanel
		.getByRole("button", { name: "Format", exact: true })
		.click();
	await exportPanel
		.getByRole("radio", { name: "WebM (VP9) - Smaller file size" })
		.check();
	const downloadPromise = page.waitForEvent("download");
	await exportPanel
		.getByRole("button", { name: "Export", exact: true })
		.click();
	const path = testInfo.outputPath("sfx.webm");
	await (await downloadPromise).saveAs(path);
	const bytes = await readFile(path);
	const levels = await page.evaluate(
		async ({ base64 }) => {
			const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const context = new AudioContext();
			try {
				const audio = await context.decodeAudioData(data.buffer.slice(0));
				const samples = audio.getChannelData(0);
				const window = (from: number, to: number) => {
					const slice = samples.slice(
						Math.floor(from * audio.sampleRate),
						Math.floor(to * audio.sampleRate),
					);
					return Math.sqrt(
						slice.reduce((sum, value) => sum + value * value, 0) / slice.length,
					);
				};
				return {
					ding: window(0.02, 0.3),
					gap: window(1.4, 1.9),
					beep: window(2.2, 2.8),
				};
			} finally {
				await context.close();
			}
		},
		{ base64: bytes.toString("base64") },
	);
	expect(levels.ding).toBeGreaterThan(0.05);
	expect(levels.beep).toBeGreaterThan(0.2);
	expect(levels.gap).toBeLessThan(0.01);
});
