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

type Job = {
	status: string;
	clip?: { start: number; end: number };
	error?: { code: string };
};

/**
 * T4.7: narration goes through the local server's speech engine (here the
 * fake TTS_COMMAND engine from playwright.config.ts), lands as one undoable
 * audio clip and is in the export. The AI uses the same job.
 */
test("narration from the panel and the AI becomes undoable audio in the export", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "Sounds", exact: true }).click();
	await page.getByRole("tab", { name: "Narration", exact: true }).click();
	const engine = page.getByLabel("Speech engine", { exact: true });
	await expect(engine).toContainText("bun (this computer)");
	// "Hello there" = 11 characters → 0.3 + 0.66 s from the fake engine.
	await page.getByLabel("Text to read", { exact: true }).fill("Hello there");
	await page
		.getByRole("button", { name: "Generate speech", exact: true })
		.click();
	const status = page.getByTestId("narration-status");
	await expect(status).toHaveAttribute("data-narration-status", "complete");
	await expect(status).toContainText("Added 1.0 s of narration at 0.0 s");
	await expect
		.poll(async () => (await audioClips(request)).map((clip) => clip.name))
		.toEqual(["Narration: Hello there"]);
	await page.screenshot({ path: testInfo.outputPath("narration.png") });

	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect.poll(async () => (await audioClips(request)).length).toBe(0);
	await page.keyboard.press("Control+Shift+z");
	await expect.poll(async () => (await audioClips(request)).length).toBe(1);

	const started = await bridgeTool<{ id: string }>({
		request,
		name: "generate_narration",
		input: { text: "Second line", start: 3 },
	});
	expect(started.ok).toBe(true);
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<Job>({
						request,
						name: "get_narration_job",
						input: { jobId: started.output.id },
					})
				).output.status,
		)
		.toBe("complete");
	const job = await bridgeTool<Job>({
		request,
		name: "get_narration_job",
		input: { jobId: started.output.id },
	});
	expect(job.output.clip?.start).toBeCloseTo(3, 2);
	expect(job.output.clip?.end).toBeCloseTo(3.96, 1);

	// A crashing engine fails the job and adds nothing.
	const broken = await bridgeTool<{ id: string }>({
		request,
		name: "generate_narration",
		input: { text: "[fail]", start: 6 },
	});
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<Job>({
						request,
						name: "get_narration_job",
						input: { jobId: broken.output.id },
					})
				).output.error?.code,
		)
		.toBe("PROVIDER_FAILED");
	expect(await audioClips(request)).toHaveLength(2);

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
	const path = testInfo.outputPath("narration.webm");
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
					first: window(0.2, 0.8),
					gap: window(1.5, 2.5),
					second: window(3.2, 3.8),
				};
			} finally {
				await context.close();
			}
		},
		{ base64: bytes.toString("base64") },
	);
	expect(levels.first).toBeGreaterThan(0.1);
	expect(levels.second).toBeGreaterThan(0.1);
	expect(levels.gap).toBeLessThan(0.01);
});
