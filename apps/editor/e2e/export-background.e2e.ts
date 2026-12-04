import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import { bridgeTool, openNewProject } from "./helpers";

/** Hold the real encoder's capability probe so dismissal happens before export completes. */
async function holdEncoder({
	page,
	fail = false,
}: {
	page: Page;
	fail?: boolean;
}) {
	await page.evaluate((fail) => {
		const original = VideoEncoder.isConfigSupported.bind(VideoEncoder);
		const gate = Promise.withResolvers<void>();
		Object.assign(window, {
			releaseExportEncoder: () => {
				VideoEncoder.isConfigSupported = original;
				gate.resolve();
			},
		});
		VideoEncoder.isConfigSupported = async (config) => {
			await gate.promise;
			if (fail) throw new Error("Test encoder unavailable");
			return original(config);
		};
	}, fail);
}
async function releaseEncoder(page: Page) {
	await page.evaluate(() =>
		(
			window as unknown as { releaseExportEncoder: () => void }
		).releaseExportEncoder(),
	);
}
async function startExport({ page }: { page: Page }) {
	await page.getByRole("button", { name: "Export", exact: true }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Export", exact: true })
		.click();
	await expect(
		page
			.getByRole("dialog")
			.getByRole("heading", { name: "Exporting project" }),
	).toBeVisible();
}
async function prepare({
	page,
	request,
}: Parameters<typeof openNewProject>[0]) {
	await openNewProject({ page, request });
	const state = await bridgeTool({
		request,
		name: "add_text",
		input: { text: "Background export", start: 0, duration: 2, fontSize: 8 },
	});
	expect(state.ok).toBe(true);
	await holdEncoder({ page });
}

for (const dismiss of ["Escape", "outside", "close button"] as const) {
	test(`export survives ${dismiss} dismissal, reopens with progress and downloads while hidden`, async ({
		page,
		request,
	}, testInfo) => {
		await prepare({ page, request });
		let downloads = 0;
		page.on("download", () => downloads++);
		await startExport({ page });
		if (dismiss === "Escape") await page.keyboard.press("Escape");
		else if (dismiss === "outside")
			await page.locator("body").click({ position: { x: 500, y: 25 } });
		else await page.getByRole("button", { name: "Close export panel" }).click();
		await expect(page.getByRole("dialog")).toHaveCount(0);
		const trigger = page.getByRole("button", { name: "Export", exact: true });
		await expect(trigger).toHaveAttribute("data-exporting", "true");
		await expect(trigger).toContainText(/Exporting \d+%/);
		await trigger.click();
		await expect(
			page
				.getByRole("dialog")
				.getByRole("heading", { name: "Exporting project" }),
		).toBeVisible();
		await expect(
			page
				.getByRole("dialog")
				.getByText(/Export continues when this panel is closed/),
		).toBeVisible();
		await page.getByRole("button", { name: "Close export panel" }).click();
		const downloadPromise = page.waitForEvent("download");
		await releaseEncoder(page);
		const download = await downloadPromise;
		expect(await download.failure()).toBeNull();
		const path = testInfo.outputPath("background.mp4");
		await download.saveAs(path);
		const bytes = await readFile(path);
		const input = new Input({
			source: new BufferSource(bytes),
			formats: ALL_FORMATS,
		});
		try {
			expect(await input.computeDuration()).toBeCloseTo(2, 1);
			expect((await input.getPrimaryVideoTrack())?.codec).toBe("avc");
		} finally {
			input.dispose();
		}
		await expect(trigger).toHaveAttribute("data-exporting", "false");
		await expect(page.getByRole("dialog")).toHaveCount(0);
		expect(downloads).toBe(1);
	});
}

test("explicit cancel after reopening stops export without a download and permits a fresh export", async ({
	page,
	request,
}) => {
	await prepare({ page, request });
	let downloads = 0;
	page.on("download", () => downloads++);
	await startExport({ page });
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Export", exact: true }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Cancel", exact: true })
		.click();
	// The renderer polls cancellation every 100ms; hold its encoder until it has observed cancel.
	await page.waitForTimeout(200);
	await releaseEncoder(page);
	await expect(
		page
			.getByRole("dialog")
			.getByRole("heading", { name: "Export project", exact: true }),
	).toBeVisible();
	expect(downloads).toBe(0);
	const downloadPromise = page.waitForEvent("download");
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Export", exact: true })
		.click();
	await downloadPromise;
	expect(downloads).toBe(1);
});

test("a background failure stays visible in the header and can be reopened and retried", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "Retry export", start: 0, duration: 1, fontSize: 8 },
	});
	await holdEncoder({ page, fail: true });
	await startExport({ page });
	await page.keyboard.press("Escape");
	await releaseEncoder(page);
	const trigger = page.getByRole("button", { name: "Export", exact: true });
	await expect(trigger).toContainText("Export failed");
	await trigger.click();
	await expect(
		page.getByRole("dialog").getByText("Test encoder unavailable"),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await trigger.click();
	const downloadPromise = page.waitForEvent("download");
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Retry", exact: true })
		.click();
	await downloadPromise;
	await expect(trigger).toHaveText("Export");
});
