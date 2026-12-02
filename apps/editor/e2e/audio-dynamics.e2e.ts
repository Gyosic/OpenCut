import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { fixture, getTracks, openNewProject } from "./helpers";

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

type AudioClip = {
	id: string;
	volumeDb?: number;
	fadeIn?: number;
	fadeOut?: number;
};

async function audioClip({
	request,
}: {
	request: Parameters<typeof getTracks>[0]["request"];
}): Promise<AudioClip> {
	const tracks = await getTracks({ request });
	return tracks.find((track) => track.role === "audio")?.clips[0] as never;
}

/**
 * T3.7: fades and loudness normalization edit the clip (never the source),
 * undo as one step, and the exported file carries the same gain envelope.
 */
test("fades and loudness normalization are undoable and audible in the export", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	await importClip({ page, name: "tone-3s.wav" });
	await expect
		.poll(async () => (await audioClip({ request }))?.id)
		.toBeTruthy();
	const { id } = await audioClip({ request });
	await page.locator(`[data-element-id="${id}"]`).click();

	await page.getByLabel("Fade in", { exact: true }).fill("1");
	await page.getByLabel("Fade in", { exact: true }).press("Enter");
	await page.getByLabel("Fade out", { exact: true }).fill("0.5");
	await page.getByLabel("Fade out", { exact: true }).press("Enter");
	await expect
		.poll(async () => {
			const clip = await audioClip({ request });
			return [clip.fadeIn, clip.fadeOut];
		})
		.toEqual([1, 0.5]);

	const before = (await audioClip({ request })).volumeDb ?? 0;
	await page.getByLabel("Target loudness").selectOption("-23");
	await page.getByRole("button", { name: "Normalize", exact: true }).click();
	const status = page.getByTestId("loudness-status");
	await expect(status).toHaveAttribute("data-loudness-status", "complete");
	const text = (await status.textContent()) ?? "";
	const measured = Number(text.match(/Measured ([-+]?\d+(\.\d+)?) LUFS/)?.[1]);
	expect(Number.isFinite(measured)).toBe(true);
	const normalized = (await audioClip({ request })).volumeDb ?? 0;
	expect(normalized).toBeCloseTo(-23 - measured, 0);
	expect(normalized).not.toBeCloseTo(before, 0);
	await page.screenshot({ path: testInfo.outputPath("audio-dynamics.png") });

	// One undo step restores the volume; fades stay.
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect
		.poll(async () => (await audioClip({ request })).volumeDb ?? 0)
		.toBeCloseTo(before, 3);
	expect((await audioClip({ request })).fadeIn).toBe(1);
	await page.keyboard.press("Control+Shift+z");
	await expect
		.poll(async () => (await audioClip({ request })).volumeDb ?? 0)
		.toBeCloseTo(normalized, 3);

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
	const download = await downloadPromise;
	const path = testInfo.outputPath("fades.webm");
	await download.saveAs(path);
	const bytes = await readFile(path);

	const rms = await page.evaluate(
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
					start: window(0, 0.1),
					rising: window(0.45, 0.55),
					middle: window(1.5, 2.2),
					end: window(2.92, 3),
				};
			} finally {
				await context.close();
			}
		},
		{ base64: bytes.toString("base64") },
	);
	// Fade-in starts near silence, is about half way at 0.5 s; fade-out ends low.
	expect(rms.middle).toBeGreaterThan(0.01);
	expect(rms.start).toBeLessThan(rms.middle * 0.15);
	expect(rms.rising / rms.middle).toBeGreaterThan(0.35);
	expect(rms.rising / rms.middle).toBeLessThan(0.65);
	expect(rms.end).toBeLessThan(rms.middle * 0.2);
});
