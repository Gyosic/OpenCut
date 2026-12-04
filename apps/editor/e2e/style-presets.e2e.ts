import { expect, test } from "@playwright/test";
import {
	bridgeTool,
	getTracks,
	openNewProject,
	projectIdFromUrl,
	waitForBridge,
} from "./helpers";

type TextClip = {
	id: string;
	type: string;
	text?: string;
	style?: { fontSize: number; color: string };
};
const texts = async (request: Parameters<typeof getTracks>[0]["request"]) =>
	(await getTracks({ request }))
		.flatMap((track) => track.clips as TextClip[])
		.filter((clip) => clip.type === "text")
		.sort((a, b) => (a.text ?? "").localeCompare(b.text ?? ""));

/**
 * T5.5: a clip's style is saved from the panel, applied to several selected
 * clips in one undo step, and the preset outlives a reload; the AI uses it too.
 */
test("style presets save from a clip and restyle a selection in one step", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	const add = async (text: string, start: number) =>
		(
			await bridgeTool<{ id: string }>({
				request,
				name: "add_text",
				input: { text, start, duration: 1 },
			})
		).output.id;
	const title = await add("A title", 0);
	const second = await add("B second", 1);
	const third = await add("C third", 2);
	await bridgeTool({
		request,
		name: "update_text",
		input: {
			clipIds: [title],
			fontSize: 120,
			color: "#ffcc00",
			backgroundColor: "#202020",
		},
	});

	await page.locator(`[data-element-id="${title}"]`).click();
	const panel = page.getByTestId("style-presets");
	await page.getByText("Style presets", { exact: true }).click();
	await panel.getByPlaceholder("New preset name").fill("Yellow title");
	await panel
		.getByRole("button", { name: "Save this clip's style", exact: true })
		.click();
	await expect(panel.getByRole("status")).toHaveText("Saved.");

	await page.locator(`[data-element-id="${second}"]`).click();
	await page
		.locator(`[data-element-id="${third}"]`)
		.click({ modifiers: ["Shift"] });
	await expect(
		page.getByText("2 elements selected.", { exact: true }),
	).toBeVisible();
	await expect(panel.getByLabel("Saved preset")).toContainText("Yellow title");
	await panel
		.getByRole("button", { name: "Apply to selected clips", exact: true })
		.click();
	await expect
		.poll(async () =>
			(await texts(request)).map((clip) => [clip.text, clip.style?.color]),
		)
		.toEqual([
			["A title", "#ffcc00"],
			["B second", "#ffcc00"],
			["C third", "#ffcc00"],
		]);
	expect((await texts(request))[2].style?.fontSize).toBe(120);
	await page.screenshot({ path: test.info().outputPath("style-presets.png") });

	await page.keyboard.press("Control+z");
	await expect
		.poll(async () => (await texts(request)).map((clip) => clip.style?.color))
		.toEqual(["#ffcc00", "#ffffff", "#ffffff"]);

	// Presets belong to the browser, not the project: still there after reload.
	const projectId = projectIdFromUrl({ page });
	await page.waitForTimeout(1200);
	await page.reload();
	await waitForBridge({ request, projectId });
	const listed = await bridgeTool<{ presets: Array<{ name: string }> }>({
		request,
		name: "list_style_presets",
	});
	expect(listed.output.presets.map((preset) => preset.name)).toEqual([
		"Yellow title",
	]);
	const applied = await bridgeTool({
		request,
		name: "apply_style_preset",
		input: { preset: "yellow title", clipIds: [(await texts(request))[2].id] },
	});
	expect(applied.ok).toBe(true);
	await expect
		.poll(async () => (await texts(request)).map((clip) => clip.style?.color))
		.toEqual(["#ffcc00", "#ffffff", "#ffcc00"]);
});
