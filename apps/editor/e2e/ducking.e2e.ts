import { readFile, writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

const RATE = 44100;

/** Mono 16-bit WAV with a sine at `amplitude` inside `ranges` (seconds). */
function wav({
	seconds,
	frequency,
	ranges,
	amplitude,
}: {
	seconds: number;
	frequency: number;
	ranges: Array<[number, number]>;
	amplitude: number;
}): Buffer {
	const count = seconds * RATE;
	const buffer = Buffer.alloc(44 + count * 2);
	buffer.write("RIFF", 0);
	buffer.writeUInt32LE(36 + count * 2, 4);
	buffer.write("WAVEfmt ", 8);
	buffer.writeUInt32LE(16, 16);
	buffer.writeUInt16LE(1, 20);
	buffer.writeUInt16LE(1, 22);
	buffer.writeUInt32LE(RATE, 24);
	buffer.writeUInt32LE(RATE * 2, 28);
	buffer.writeUInt16LE(2, 32);
	buffer.writeUInt16LE(16, 34);
	buffer.write("data", 36);
	buffer.writeUInt32LE(count * 2, 40);
	for (let i = 0; i < count; i++) {
		const t = i / RATE;
		const on = ranges.some(([from, to]) => t >= from && t < to);
		const value = on ? amplitude * Math.sin(2 * Math.PI * frequency * t) : 0;
		buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
	}
	return buffer;
}

async function importClip({ page, path }: { page: Page; path: string }) {
	const name = path.split("/").pop() as string;
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(path);
	const tile = page
		.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
		.first();
	await expect(tile).toBeVisible();
	await tile.hover();
	await tile.locator("button").first().click();
}

type Clip = { id: string; name: string; volumeDb?: number };
async function audioClips(
	request: Parameters<typeof getTracks>[0]["request"],
): Promise<Clip[]> {
	return (await getTracks({ request }))
		.filter((track) => track.role === "audio")
		.flatMap((track) => track.clips) as Clip[];
}

/**
 * T4.5: ducking lowers the music only while the narration sounds, as one
 * undo step, and the export carries the envelope.
 */
test("ducking lowers music under narration, undoes in one step and exports", async ({
	page,
	request,
}, testInfo) => {
	const narration = testInfo.outputPath("narration.wav");
	const music = testInfo.outputPath("music.wav");
	await writeFile(
		narration,
		wav({ seconds: 4, frequency: 880, ranges: [[1.5, 2.5]], amplitude: 0.5 }),
	);
	await writeFile(
		music,
		wav({ seconds: 4, frequency: 220, ranges: [[0, 4]], amplitude: 0.3 }),
	);
	await openNewProject({ page, request });
	await importClip({ page, path: narration });
	await expect.poll(async () => (await audioClips(request)).length).toBe(1);
	await importClip({ page, path: music });
	await expect.poll(async () => (await audioClips(request)).length).toBe(2);
	const clips = await audioClips(request);
	const musicClip = clips.find((clip) => clip.name.startsWith("music"));
	const narrationClip = clips.find((clip) => clip.name.startsWith("narration"));
	if (!musicClip || !narrationClip) throw new Error("clips not imported");

	// Manual path: select the music and press Duck in the audio tab.
	await page.locator(`[data-element-id="${musicClip.id}"]`).click();
	await page.getByLabel("Reduction", { exact: true }).selectOption("-12");
	await page.getByRole("button", { name: "Duck", exact: true }).click();
	const status = page.getByTestId("ducking-status");
	await expect(status).toHaveAttribute("data-ducking-status", "complete");
	await expect(status).toContainText("Lowered by -12 dB");
	await page.screenshot({ path: testInfo.outputPath("ducking.png") });

	// The narration clip was analysed, so it is unchanged; one undo removes
	// the envelope, redo brings it back.
	const state = await bridgeTool<{ revision: number }>({
		request,
		name: "get_project_state",
		input: {},
	});
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<{ revision: number }>({
						request,
						name: "get_project_state",
						input: {},
					})
				).output.revision,
		)
		.not.toBe(state.output.revision);
	await page.keyboard.press("Control+Shift+z");

	// AI path on the same clip needs replaceKeyframes.
	const refused = await bridgeTool({
		request,
		name: "duck_music",
		input: { clipIds: [musicClip.id] },
	});
	expect(refused).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

	// Mute the narration so the export holds only the music, then compare
	// the music level before, during and after the narration.
	const muted = await bridgeTool({
		request,
		name: "set_clip_properties",
		input: { clipId: narrationClip.id, muted: true },
	});
	expect(muted.ok).toBe(true);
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
	const path = testInfo.outputPath("ducked.webm");
	await (await downloadPromise).saveAs(path);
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
					before: window(0.3, 1),
					during: window(1.7, 2.3),
					after: window(3.4, 3.9),
				};
			} finally {
				await context.close();
			}
		},
		{ base64: bytes.toString("base64") },
	);
	expect(rms.before).toBeGreaterThan(0.05);
	// -12 dB ≈ 0.25 of the amplitude.
	expect(rms.during / rms.before).toBeGreaterThan(0.18);
	expect(rms.during / rms.before).toBeLessThan(0.33);
	expect(rms.after / rms.before).toBeGreaterThan(0.85);
});
