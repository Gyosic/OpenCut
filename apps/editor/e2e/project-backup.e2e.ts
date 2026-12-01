import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import {
	bridgeTool,
	dismissDialogs,
	fixture,
	getTracks,
	mainClips,
	openNewProject,
	projectIdFromUrl,
	waitForBridge,
} from "./helpers";

async function importMedia({ page, name }: { page: Page; name: string }) {
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.setInputFiles(fixture(name));
	const tile = page
		.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
		.first();
	await expect(tile).toBeVisible();
	await tile.hover();
	await tile.locator("button").first().click();
}
async function backup({ page, path }: { page: Page; path: string }) {
	await page.getByRole("button", { name: "Project file", exact: true }).click();
	const pending = page.waitForEvent("download");
	await page
		.getByRole("menuitem", { name: "Save project backup", exact: true })
		.click();
	const download = await pending;
	expect(await download.failure()).toBeNull();
	expect(download.suggestedFilename()).toMatch(/\.opencut$/);
	await download.saveAs(path);
}

test("backup restores edited media in a new project and a fresh browser, with isolated undo history", async ({
	page,
	request,
	browser,
}, testInfo) => {
	const originalId = await openNewProject({ page, request });
	await importMedia({ page, name: "test-4s.webm" });
	await importMedia({ page, name: "tone-3s.wav" });
	const [clip] = await mainClips({ request });
	await bridgeTool({
		request,
		name: "split_clip",
		input: { clipId: clip.id, time: 1.5 },
	});
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "한국어 백업 복원", start: 0, duration: 2 },
	});
	const tracks = await getTracks({ request });
	const media = await bridgeTool<{
		assets: Array<{ id: string; name: string }>;
	}>({ request, name: "get_media_assets" });
	const path = testInfo.outputPath("edited.opencut");
	await backup({ page, path });

	// Same-browser restore must create another project, never overwrite the source.
	await page
		.getByLabel("Import project backup", { exact: true })
		.setInputFiles(path);
	await page.waitForURL(
		(url) =>
			url.pathname.startsWith("/editor/") && !url.pathname.includes(originalId),
	);
	const restoredId = projectIdFromUrl({ page });
	await waitForBridge({ request, projectId: restoredId });
	await dismissDialogs({ page });
	expect(await getTracks({ request })).toEqual(tracks);
	const undo = await bridgeTool({ request, name: "undo" });
	expect(undo.ok).toBe(false);
	expect(undo.error?.code).toBe("OUT_OF_RANGE");
	expect(await getTracks({ request })).toEqual(tracks);
	await page.reload();
	await waitForBridge({ request, projectId: restoredId });
	await dismissDialogs({ page });
	expect(await getTracks({ request })).toEqual(tracks);
	await page.goto(`/editor/${originalId}`);
	await waitForBridge({ request, projectId: originalId });
	await dismissDialogs({ page });
	expect(await getTracks({ request })).toEqual(tracks);

	// This context has no IndexedDB, OPFS, cache, or references to the source files.
	const fresh = await browser.newContext();
	try {
		await fresh.addInitScript(() =>
			localStorage.setItem("opencut-locale", "en"),
		);
		const restoredPage = await fresh.newPage();
		await restoredPage.goto("/projects");
		await dismissDialogs({ page: restoredPage });
		await restoredPage
			.getByLabel("Import project backup", { exact: true })
			.setInputFiles(path);
		await restoredPage.waitForURL(/\/editor\//);
		const freshId = projectIdFromUrl({ page: restoredPage });
		await waitForBridge({ request, projectId: freshId });
		await dismissDialogs({ page: restoredPage });
		expect(freshId).not.toBe(originalId);
		expect(freshId).not.toBe(restoredId);
		expect(await getTracks({ request })).toEqual(tracks);
		for (const asset of media.output.assets) {
			const hash = await restoredPage.evaluate(
				async ({ projectId, assetId }) => {
					const root = await navigator.storage.getDirectory();
					const directory = await root.getDirectoryHandle(
						`media-files-${projectId}`,
					);
					const file = await (await directory.getFileHandle(assetId)).getFile();
					const digest = new Uint8Array(
						await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
					);
					return Array.from(digest, (value) =>
						value.toString(16).padStart(2, "0"),
					).join("");
				},
				{ projectId: freshId, assetId: asset.id },
			);
			expect(hash).toBe(
				createHash("sha256")
					.update(await readFile(fixture(asset.name)))
					.digest("hex"),
			);
		}
		await restoredPage
			.getByRole("button", { name: "Play", exact: true })
			.click();
		await expect
			.poll(
				async () =>
					(
						await bridgeTool<{ time: number }>({
							request,
							name: "get_current_playhead",
						})
					).output.time,
			)
			.toBeGreaterThan(0.2);
		await restoredPage
			.getByRole("button", { name: "Pause", exact: true })
			.click();
		await restoredPage.screenshot({
			path: testInfo.outputPath("restored-project.png"),
		});
	} finally {
		await fresh.close();
	}
});

test("corrupted backups leave the open project and its revision intact and can be retried", async ({
	page,
	request,
}, testInfo) => {
	const projectId = await openNewProject({ page, request });
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "보존할 내용", start: 0, duration: 2 },
	});
	const before = await getTracks({ request });
	const state = await bridgeTool({ request, name: "get_project_state" });
	const path = testInfo.outputPath("valid.opencut");
	await backup({ page, path });
	const bytes = await readFile(path);
	bytes[bytes.length - 1] ^= 1;
	for (let attempt = 0; attempt < 2; attempt++) {
		await page
			.getByLabel("Import project backup", { exact: true })
			.setInputFiles({
				name: "broken.opencut",
				mimeType: "application/octet-stream",
				buffer: bytes,
			});
		await expect(
			page
				.getByRole("alert")
				.filter({ hasText: "This project backup is damaged or invalid." }),
		).toBeVisible();
		expect(page.url()).toContain(projectId);
		expect(await getTracks({ request })).toEqual(before);
		const after = await bridgeTool({ request, name: "get_project_state" });
		expect(after.revision).toBe(state.revision);
	}
});
