import { expect, test } from "@playwright/test";
import { bridgeTool, fixture, getTracks, openNewProject } from "./helpers";

test("local RMS finds quiet tail, previews removal and restores original tracks", async ({
	page,
	request,
}) => {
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
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
		)
		.toBe(2);
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	await page.getByText("Silence editing", { exact: true }).click();
	await page
		.getByRole("button", { name: "Analyze silence", exact: true })
		.click();
	await expect(
		page.getByText("Found 1 silence candidates.", { exact: true }),
	).toBeVisible();
	await page
		.getByRole("group", { name: "Choose candidates to remove" })
		.getByRole("checkbox")
		.check();
	const before = await getTracks({ request });
	await page
		.getByRole("button", { name: "Preview silence removal", exact: true })
		.click();
	expect(await getTracks({ request })).toEqual(before);
	const card = page
		.locator('[data-testid="edit-plan"]')
		.filter({ hasText: "Remove selected silence ranges" });
	await card.getByRole("button", { name: "Apply", exact: true }).click();
	const after = await getTracks({ request });
	expect(
		after.find((track) => track.role === "main")?.clips[0].end,
	).toBeCloseTo(3.15, 1);
	expect(
		after.find((track) => track.role === "audio")?.clips[0].end,
	).toBeCloseTo(3);
	await card.getByRole("button", { name: "Roll back", exact: true }).click();
	expect(await getTracks({ request })).toEqual(before);
	await page.screenshot({ path: test.info().outputPath("silence-review.png") });
});

test("silence analysis cannot apply stale ranges and settings changes clear the old result", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "무음 화면", start: 0, duration: 2 },
	});
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	await page.getByText("Silence editing", { exact: true }).click();
	await page
		.getByRole("button", { name: "Analyze silence", exact: true })
		.click();
	await expect(
		page.getByText("Found 1 silence candidates.", { exact: true }),
	).toBeVisible();
	await page
		.getByRole("group", { name: "Choose candidates to remove" })
		.getByRole("checkbox")
		.check();
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "나중 편집", start: 2, duration: 1 },
	});
	const before = await getTracks({ request });
	await page
		.getByRole("button", { name: "Preview silence removal", exact: true })
		.click();
	await expect(
		page.getByText("The timeline changed. Analyze silence again.", {
			exact: true,
		}),
	).toBeVisible();
	expect(await getTracks({ request })).toEqual(before);
	await page.getByLabel("Silence threshold (dBFS)").fill("-35");
	await expect(
		page.getByText("Found 1 silence candidates.", { exact: true }),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Preview silence removal", exact: true }),
	).toHaveCount(0);
});
