import { expect, type Page, test } from "@playwright/test";
import {
	bridgeTool,
	fixture,
	getTracks,
	openNewProject,
	waitForBridge,
} from "./helpers";

async function importClip({ page }: { page: Page }) {
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("test-4s.webm"));
	const tile = page
		.locator("div.group", { has: page.locator('span[title="test-4s.webm"]') })
		.first();
	await expect(tile).toBeVisible();
	await tile.hover();
	await tile.locator("button").first().click();
}

type Clip = {
	id: string;
	type: string;
	start: number;
	end: number;
	text?: string;
};
const clips = async (request: Parameters<typeof getTracks>[0]["request"]) =>
	(await getTracks({ request })).flatMap((track) => track.clips) as Clip[];
const captions = async (request: Parameters<typeof getTracks>[0]["request"]) =>
	(await clips(request))
		.filter((clip) => clip.type === "text")
		.map((clip) => [clip.text, clip.start, clip.end]);

/**
 * T5.3: an AI's saved visual descriptions are kept with the project, shown
 * in the clip panel for review, and become subtitles in one undo step.
 */
test("saved visual descriptions persist and become reviewed subtitles", async ({
	page,
	request,
}, testInfo) => {
	const projectId = await openNewProject({ page, request });
	await importClip({ page });
	await expect.poll(async () => (await clips(request))[0]?.id).toBeTruthy();
	const [video] = await clips(request);

	const saved = await bridgeTool<{ id: string }>({
		request,
		name: "save_visual_descriptions",
		input: {
			clipId: video.id,
			model: "e2e-model",
			segments: [
				{
					sourceStart: 0.5,
					sourceEnd: 1.5,
					text: "설정 창이 열린다",
					confidence: 0.9,
				},
				{
					sourceStart: 2,
					sourceEnd: 3,
					text: "Low confidence guess",
					confidence: 0.3,
				},
			],
		},
	});
	expect(saved).toMatchObject({ ok: true });
	// Saving does not touch the timeline.
	expect(await captions(request)).toEqual([]);

	// Persisted with the project.
	await page.waitForTimeout(1200);
	await page.reload();
	await waitForBridge({ request, projectId });
	await page.locator(`[data-element-id="${video.id}"]`).click();
	await page.getByRole("button", { name: "Blending", exact: true }).click();
	const section = page.getByTestId("descriptions");
	await expect(section).toContainText("설정 창이 열린다");
	await expect(section).toContainText("e2e-model");
	await expect(section).toContainText("90%");
	await section.getByText("Low confidence guess").click();
	await page.screenshot({ path: testInfo.outputPath("descriptions.png") });

	await section
		.getByRole("button", { name: "Insert as subtitles", exact: true })
		.click();
	await expect
		.poll(() => captions(request))
		.toEqual([
			["설정 창이 열린다", 0.5, 1.5],
			["Low confidence guess", 2, 3],
		]);
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect.poll(() => captions(request)).toEqual([]);

	// The AI inserts only confident ones; then deletes the analysis (subtitles stay).
	const inserted = await bridgeTool({
		request,
		name: "insert_description_captions",
		input: { analysisId: saved.output.id, minConfidence: 0.5 },
	});
	expect(inserted.ok).toBe(true);
	await expect
		.poll(() => captions(request))
		.toEqual([["설정 창이 열린다", 0.5, 1.5]]);
	await bridgeTool({
		request,
		name: "delete_visual_descriptions",
		input: { analysisId: saved.output.id },
	});
	const listed = await bridgeTool<{ analyses: unknown[] }>({
		request,
		name: "get_visual_descriptions",
	});
	expect(listed.output.analyses).toEqual([]);
	expect(await captions(request)).toEqual([["설정 창이 열린다", 0.5, 1.5]]);
});
