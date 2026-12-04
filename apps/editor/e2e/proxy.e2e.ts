import { expect, test, type Page } from "@playwright/test";
import { fixture, getTracks, openNewProject, waitForBridge } from "./helpers";

/** Whether the preview shows red on the left and blue on the right. */
async function previewColors(page: Page) {
	const png = await page
		.getByTestId("preview-canvas")
		.locator("canvas")
		.screenshot();
	return page.evaluate(async (base64) => {
		const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
		const bitmap = await createImageBitmap(blob);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		ctx.drawImage(bitmap, 0, 0);
		const y = Math.round(bitmap.height / 2);
		const at = (x: number) => ctx.getImageData(Math.round(x), y, 1, 1).data;
		const [lr, , lb] = at(bitmap.width / 4);
		const [rr, , rb] = at((bitmap.width * 3) / 4);
		return { leftRed: lr > 150 && lb < 90, rightBlue: rb > 150 && rr < 90 };
	}, png.toString("base64"));
}

/**
 * Which files the preview decoded: steps frames back and forth and reads
 * the render diagnostics. They flush every 60 frames and may hold frames
 * from before, so only the second flush is used.
 */
async function decodedSources(page: Page) {
	await page.evaluate(() => {
		(document.activeElement as HTMLElement | null)?.blur();
		window.__renderPerfSummary = undefined;
		window.__renderPerf = true;
	});
	await page.mouse.click(700, 820);
	let step = 0;
	const stepUntilFlush = async () => {
		while (!(await page.evaluate(() => Boolean(window.__renderPerfSummary)))) {
			if (step > 400) throw new Error("render diagnostics never flushed");
			await page.keyboard.press(step++ % 2 ? "ArrowLeft" : "ArrowRight");
			await page.waitForTimeout(40);
		}
	};
	await stepUntilFlush();
	await page.evaluate(() => {
		window.__renderPerfSummary = undefined;
	});
	await stepUntilFlush();
	return page.evaluate(() => {
		window.__renderPerf = false;
		const rows = window.__renderPerfSummary?.counters ?? [];
		const total = (name: string) =>
			Number(rows.find((row) => row.counter === name)?.total ?? 0);
		return {
			proxy: total("videoFrame.proxy"),
			original: total("videoFrame.original"),
		};
	});
}

/**
 * T6.3 (D-044): a 1440p import gets a 720p proxy in the background, the
 * preview shows the same picture with it, the Proxy/Original switch works,
 * the proxy survives a reload and can be deleted.
 */
test("large video gets a proxy used by the preview", async ({
	page,
	request,
}) => {
	test.setTimeout(180_000);
	const projectId = await openNewProject({ page, request });
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("large-1440p-1s.webm"));
	const tile = page
		.locator("div.group", {
			has: page.locator('span[title="large-1440p-1s.webm"]'),
		})
		.first();
	const badge = tile.getByTestId("proxy-badge");
	await expect(badge).toHaveAttribute("data-status", "ready", {
		timeout: 60_000,
	});
	await expect(badge).toHaveText("Proxy");

	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () => (await getTracks({ request })).flatMap((t) => t.clips).length,
		)
		.toBe(1);
	const toggle = page.getByTestId("preview-source");
	await expect(toggle).toHaveText("Proxy");
	await expect
		.poll(() => previewColors(page), { timeout: 15_000 })
		.toEqual({ leftRed: true, rightBlue: true });
	const withProxy = await decodedSources(page);
	expect(withProxy.proxy).toBeGreaterThan(0);
	expect(withProxy.original).toBe(0);

	await toggle.click();
	await expect(toggle).toHaveText("Original");
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expect
		.poll(() => previewColors(page), { timeout: 15_000 })
		.toEqual({ leftRed: true, rightBlue: true });
	const withOriginal = await decodedSources(page);
	expect(withOriginal.original).toBeGreaterThan(0);
	expect(withOriginal.proxy).toBe(0);
	await toggle.click();
	await expect(toggle).toHaveText("Proxy");

	// Stored in OPFS: still ready after a reload, without regenerating.
	await page.reload();
	await waitForBridge({ request, projectId });
	await expect(badge).toHaveAttribute("data-status", "ready", {
		timeout: 15_000,
	});
	const stored = await page.evaluate(async (id) => {
		const root = await navigator.storage.getDirectory();
		const dir = await root.getDirectoryHandle(`media-proxies-${id}`);
		const names: string[] = [];
		for await (const name of (
			dir as unknown as { keys(): AsyncIterable<string> }
		).keys())
			names.push(name);
		const file = await (await dir.getFileHandle(names[0])).getFile();
		return { count: names.length, size: file.size };
	}, projectId);
	expect(stored.count).toBe(1);
	expect(stored.size).toBeGreaterThan(0);

	// Delete the proxy from the tile menu: badge and switch disappear.
	await tile.click({ button: "right" });
	await page.getByRole("menuitem", { name: "Delete proxy" }).click();
	await expect(badge).toHaveCount(0);
	await expect(page.getByTestId("preview-source")).toHaveCount(0);
	await expect
		.poll(() => previewColors(page), { timeout: 15_000 })
		.toEqual({ leftRed: true, rightBlue: true });
});
