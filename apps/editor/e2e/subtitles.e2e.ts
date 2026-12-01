import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
	bridgeTool,
	getTracks,
	openNewProject,
	waitForBridge,
} from "./helpers";

const vtt =
	"WEBVTT\n\nintro\n00:00.250 --> 00:01.000\n안녕하세요\n\n00:01.500 --> 00:02.250\n다음 화면\n";

test("VTT import, subtitle editing, undo, reload and SRT/VTT downloads preserve text and times", async ({
	page,
	request,
}) => {
	const projectId = await openNewProject({ page, request });
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	await page
		.locator('input[accept=".srt,.ass,.vtt"]')
		.setInputFiles({
			name: "example.vtt",
			mimeType: "text/vtt",
			buffer: Buffer.from(vtt),
		});
	const row = page.getByRole("form", { name: "Caption 1", exact: true });
	await expect(row.getByLabel("Content", { exact: true })).toHaveValue(
		"안녕하세요",
	);
	await row.getByLabel("Content", { exact: true }).fill("수정한 자막\n둘째 줄");
	await row.getByLabel("Start (seconds)").fill("0.4");
	await row.getByLabel("End (seconds)").fill("1.2");
	await row.getByRole("button", { name: "Save caption", exact: true }).click();
	let tracks = await getTracks({ request });
	const textTrack = tracks.find((track) => track.type === "text");
	if (!textTrack) throw new Error("Text track missing");
	expect(textTrack?.clips.map((clip) => [clip.start, clip.end])).toEqual([
		[0.4, 1.2],
		[1.5, 2.25],
	]);
	await bridgeTool({ request, name: "undo" });
	await expect(row.getByLabel("Content", { exact: true })).toHaveValue(
		"안녕하세요",
	);
	await bridgeTool({ request, name: "redo" });
	await expect(row.getByLabel("Content", { exact: true })).toHaveValue(
		"수정한 자막\n둘째 줄",
	);
	for (const format of ["SRT", "VTT"]) {
		const pending = page.waitForEvent("download");
		await page
			.getByRole("button", { name: `Export ${format}`, exact: true })
			.click();
		const download = await pending;
		const path = await download.path();
		if (!path) throw new Error("Download missing");
		const content = await readFile(path, "utf8");
		expect(content).toContain("수정한 자막\n둘째 줄");
		expect(content).toContain(
			format === "VTT"
				? "00:00:00.400 --> 00:00:01.200"
				: "00:00:00,400 --> 00:00:01,200",
		);
	}
	await row.getByRole("button", { name: "Delete", exact: true }).click();
	tracks = await getTracks({ request });
	expect(
		tracks.find((track) => track.id === textTrack?.id)?.clips,
	).toHaveLength(1);
	await bridgeTool({ request, name: "undo" });
	await expect(row.getByLabel("Content", { exact: true })).toHaveValue(
		"수정한 자막\n둘째 줄",
	);
	await page.waitForTimeout(1200);
	await page.reload();
	await waitForBridge({ request, projectId });
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	await page
		.getByLabel("Text track to edit as subtitles")
		.selectOption(textTrack.id);
	await expect(row.getByLabel("Content", { exact: true })).toHaveValue(
		"수정한 자막\n둘째 줄",
	);
});

test("subtitle invalid input cannot edit the timeline and selected track export is isolated", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "다른 트랙", start: 0, duration: 3 },
	});
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	const file = page.locator('input[accept=".srt,.ass,.vtt"]');
	await file.setInputFiles({
		name: "bad.vtt",
		mimeType: "text/vtt",
		buffer: Buffer.from("bad header"),
	});
	await expect(
		page.getByText("Invalid WebVTT header", { exact: true }),
	).toBeVisible();
	expect(
		(await getTracks({ request })).filter((track) => track.type === "text"),
	).toHaveLength(1);
	await file.setInputFiles({
		name: "valid.srt",
		mimeType: "application/x-subrip",
		buffer: Buffer.from("1\n00:00:01,000 --> 00:00:02,000\n선택한 자막\n"),
	});
	const row = page.getByRole("form", { name: "Caption 1", exact: true });
	await expect(row.getByLabel("Content", { exact: true })).toHaveValue(
		"선택한 자막",
	);
	const before = await bridgeTool({ request, name: "get_project_state" });
	await row.getByLabel("End (seconds)").fill("0.5");
	await row.getByRole("button", { name: "Save caption", exact: true }).click();
	await expect(
		row.getByText(
			"Enter text, a start time of at least zero and an end time after the start.",
			{ exact: true },
		),
	).toBeVisible();
	await expect(row.getByLabel("End (seconds)")).toBeFocused();
	expect(
		(await bridgeTool({ request, name: "get_project_state" })).revision,
	).toBe(before.revision);
	await row.getByLabel("End (seconds)").fill("2");
	await row.getByLabel("Content", { exact: true }).focus();
	await page.keyboard.press("s");
	expect(
		(await bridgeTool({ request, name: "get_project_state" })).revision,
	).toBe(before.revision);
	const pending = page.waitForEvent("download");
	await page.getByRole("button", { name: "Export VTT", exact: true }).click();
	const download = await pending;
	const path = await download.path();
	if (!path) throw new Error("Download missing");
	const content = await readFile(path, "utf8");
	expect(content).toContain("선택한 자막");
	expect(content).not.toContain("다른 트랙");
});
