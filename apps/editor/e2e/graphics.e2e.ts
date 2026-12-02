import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

/** Count preview pixels close to an RGB colour (decoded in the page). */
async function countColor({
	page,
	rgb,
}: {
	page: Page;
	rgb: [number, number, number];
}): Promise<number> {
	const canvas = page.locator("canvas").first();
	await expect(canvas).toBeVisible();
	const png = await canvas.screenshot();
	return page.evaluate(
		async ({ base64, rgb }) => {
			const blob = await (
				await fetch(`data:image/png;base64,${base64}`)
			).blob();
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("no 2d context");
			ctx.drawImage(bitmap, 0, 0);
			const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
			let count = 0;
			for (let i = 0; i < data.length; i += 4) {
				if (
					Math.abs(data[i] - rgb[0]) < 40 &&
					Math.abs(data[i + 1] - rgb[1]) < 40 &&
					Math.abs(data[i + 2] - rgb[2]) < 40
				)
					count++;
			}
			return count;
		},
		{ base64: png.toString("base64"), rgb },
	);
}

const graphicClips = async (
	request: Parameters<typeof getTracks>[0]["request"],
) =>
	(await getTracks({ request }))
		.flatMap((track) => track.clips)
		.filter((clip) => clip.type === "graphic") as Array<{
		id: string;
		shape?: string;
	}>;

test("AI arrows render in the preview, restyle, and undo like manual edits", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	expect(await countColor({ page, rgb: [0, 255, 0] })).toBe(0);

	const added = await bridgeTool<{ id: string }>({
		request,
		name: "add_graphic",
		input: {
			shape: "arrow",
			start: 0,
			duration: 5,
			params: { color: "#00ff00", bend: 30 },
			rotation: 30,
		},
	});
	expect(added.ok).toBe(true);
	await expect
		.poll(() => countColor({ page, rgb: [0, 255, 0] }))
		.toBeGreaterThan(500);

	await bridgeTool({
		request,
		name: "update_graphic",
		input: { clipIds: [added.output.id], params: { color: "#0000ff" } },
	});
	await expect
		.poll(() => countColor({ page, rgb: [0, 0, 255] }))
		.toBeGreaterThan(500);
	expect(await countColor({ page, rgb: [0, 255, 0] })).toBe(0);

	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect
		.poll(() => countColor({ page, rgb: [0, 255, 0] }))
		.toBeGreaterThan(500);
	await page.screenshot({ path: testInfo.outputPath("arrow.png") });
});

test("a speech bubble can be added from the shapes panel and its tail changed", async ({
	page,
	request,
}, testInfo) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "Stickers", exact: true }).click();
	await page
		.getByPlaceholder(/search/i)
		.first()
		.fill("bubble");
	const image = page.getByRole("img", { name: "Speech bubble", exact: true });
	await expect(image).toBeVisible();
	await image.hover();
	await page
		.locator("div.group", { has: image })
		.first()
		.locator("button")
		.first()
		.click();
	await expect
		.poll(async () => (await graphicClips(request)).map((clip) => clip.shape))
		.toEqual(["speech-bubble"]);
	// White bubble on the black canvas.
	await expect
		.poll(() => countColor({ page, rgb: [255, 255, 255] }))
		.toBeGreaterThan(2000);

	const [bubble] = await graphicClips(request);
	const result = await bridgeTool({
		request,
		name: "update_graphic",
		input: {
			clipIds: [bubble.id],
			params: { tail: "top-right", fill: "#ffcc00" },
		},
	});
	expect(result.ok).toBe(true);
	await expect
		.poll(() => countColor({ page, rgb: [255, 204, 0] }))
		.toBeGreaterThan(2000);
	await page.screenshot({ path: testInfo.outputPath("bubble.png") });
});
