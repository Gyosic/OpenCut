import { expect, test } from "@playwright/test";
import { getTracks, openNewProject } from "./helpers";

/**
 * T6.2 (D-043): the timeline mounts only clips near the visible scroll range.
 * Scrolling brings far clips in, and a selected clip stays mounted (and
 * editable from the keyboard) after it scrolls out of view.
 */
test("timeline mounts clips near the view and keeps the selection", async ({
	page,
	request,
}) => {
	test.setTimeout(120_000);
	await openNewProject({ page, request });
	const calls = Array.from({ length: 60 }, (_, index) => ({
		name: "add_text",
		input: { text: `T${index}`, start: index, duration: 1 },
	}));
	const response = await request.post("/api/agent/bridge/call", {
		data: { type: "batch", label: "texts", calls },
	});
	expect((await response.json()).result?.ok).toBe(true);
	const ids = (await getTracks({ request }))
		.flatMap((track) => track.clips as Array<{ id: string; start: number }>)
		.sort((a, b) => a.start - b.start)
		.map((clip) => clip.id);
	expect(ids).toHaveLength(60);
	const clip = (index: number) =>
		page.locator(`[data-element-id="${ids[index]}"]`);
	const mounted = () => page.locator("[data-element-id]").count();

	await expect(clip(0)).toBeVisible();
	// add_text selected the last clip (T59), so that one stays mounted.
	await expect(clip(59)).toHaveCount(1);
	await expect(clip(58)).toHaveCount(0);
	expect(await mounted()).toBeLessThan(40);

	const scrollTimeline = (to: "start" | "end") =>
		page.evaluate((where) => {
			const anyClip = document.querySelector("[data-element-id]");
			let node = anyClip?.parentElement ?? null;
			while (node && !(node.scrollWidth > node.clientWidth + 50))
				node = node.parentElement;
			if (!node) throw new Error("no horizontal scroller");
			node.scrollLeft = where === "end" ? node.scrollWidth : 0;
			node.dispatchEvent(new Event("scroll"));
		}, to);

	await scrollTimeline("end");
	await expect(clip(58)).toHaveCount(1);
	await expect(clip(0)).toHaveCount(0);

	// Select the first clip, scroll away: it stays mounted and Delete works.
	await scrollTimeline("start");
	await clip(0).click();
	await scrollTimeline("end");
	await expect(clip(58)).toHaveCount(1);
	await expect(clip(0)).toHaveCount(1);
	await expect(clip(1)).toHaveCount(0);
	await page.keyboard.press("Delete");
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
		)
		.toBe(59);
	await expect(clip(0)).toHaveCount(0);
});
