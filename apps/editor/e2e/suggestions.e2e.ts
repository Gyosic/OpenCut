import { expect, test } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

/**
 * T5.4: local evidence (real audio level, saved visual descriptions) becomes
 * reviewable suggestions, then an edit plan that applies and rolls back as
 * one step, from the panel and from the AI.
 */
test("edit suggestions plan silence cuts and a highlight-only cut", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	for (const name of ["test-4s.webm", "tone-3s.wav"]) {
		await page.getByRole("button", { name: "Media", exact: true }).click();
		await page
			.locator('input[type="file"]:not([accept=".opencut"])')
			.first()
			.setInputFiles(fixture(name));
		const tile = page
			.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
			.first();
		await tile.hover();
		await tile.locator("button").first().click();
	}
	const tracks = () => getTracks({ request });
	await expect
		.poll(async () => (await tracks()).flatMap((track) => track.clips).length)
		.toBe(2);
	const before = await tracks();
	const video = before.find((track) => track.role === "main")?.clips[0] as {
		id: string;
	};
	expect(
		(
			await bridgeTool({
				request,
				name: "save_visual_descriptions",
				input: {
					clipId: video.id,
					model: "e2e-model",
					segments: [
						{
							sourceStart: 0.5,
							sourceEnd: 1.5,
							text: "Settings dialog opens",
							confidence: 0.9,
						},
					],
				},
			})
		).ok,
	).toBe(true);

	await page.getByRole("button", { name: "Captions", exact: true }).click();
	const panel = page.getByTestId("edit-suggestions");
	await panel.getByText("Edit suggestions", { exact: true }).click();
	await panel
		.getByLabel("Keep scenes about (searches visual descriptions)")
		.fill("dialog");
	await panel
		.getByRole("button", { name: "Find suggestions", exact: true })
		.click();
	await expect(panel.getByTestId("suggestions-status")).toHaveText(
		"2 suggestions",
	);
	await expect(panel).toContainText("Settings dialog opens");
	await expect(panel).toContainText(/Quiet for 0\.\d\ds/);
	await page.screenshot({ path: testInfo.outputPath("suggestions.png") });

	await panel
		.getByRole("button", { name: "Plan removing selected", exact: true })
		.click();
	expect(await tracks()).toEqual(before);
	const card = panel.locator('[data-testid="edit-plan"]');
	await card.getByRole("button", { name: "Apply", exact: true }).click();
	const cut = await tracks();
	expect(cut.find((track) => track.role === "main")?.clips[0].end).toBeCloseTo(
		3.15,
		1,
	);
	expect(cut.find((track) => track.role === "audio")?.clips[0].end).toBeCloseTo(
		3,
	);
	await card.getByRole("button", { name: "Roll back", exact: true }).click();
	expect(await tracks()).toEqual(before);

	// The AI: keep only the highlight (source 0.5–1.5 s) on every track.
	const started = await bridgeTool<{ id: string }>({
		request,
		name: "find_edit_suggestions",
		input: { silence: false, highlightQuery: "settings" },
	});
	expect(started.ok).toBe(true);
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<{ status: string }>({
						request,
						name: "get_edit_suggestions",
						input: { jobId: started.output.id },
					})
				).output.status,
		)
		.toBe("complete");
	const planned = await bridgeTool<{
		planId: string;
		preview: { durationAfter: number };
	}>({
		request,
		name: "plan_edit_suggestions",
		input: { jobId: started.output.id, mode: "keep" },
	});
	expect(planned).toMatchObject({ ok: true });
	expect(planned.output.preview.durationAfter).toBeCloseTo(1, 2);
	expect(await tracks()).toEqual(before);
	expect(
		(
			await bridgeTool({
				request,
				name: "apply_edit_plan",
				input: { planId: planned.output.planId },
			})
		).ok,
	).toBe(true);
	const kept = await tracks();
	expect(kept.find((track) => track.role === "main")?.clips[0]).toMatchObject({
		start: 0,
		end: 1,
	});
	expect(kept.find((track) => track.role === "audio")?.clips[0]).toMatchObject({
		start: 0,
		end: 1,
	});
	await bridgeTool({ request, name: "undo" });
	expect(await tracks()).toEqual(before);
});
