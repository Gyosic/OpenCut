import { expect, test } from "@playwright/test";
import {
	bridgeTool,
	dismissDialogs,
	openNewProject,
	waitForBridge,
} from "./helpers";

test("Korean shell switches to English and persists without editing the project", async ({
	page,
	request,
}) => {
	const projectId = await openNewProject({ page, request, locale: "ko" });
	await expect(page.locator("html")).toHaveAttribute("lang", "ko");
	await expect(
		page.getByRole("button", { name: "미디어", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "재생", exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: "내보내기", exact: true }).click();
	await expect(
		page.getByRole("heading", { name: "프로젝트 내보내기" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "AI 에이전트: 연결됨" }).click();
	await expect(
		page.getByRole("heading", { name: "최근 AI 작업" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	const before = await bridgeTool({ request, name: "get_project_state" });
	const language = page.getByRole("combobox", { name: "언어", exact: true });
	await language.focus();
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
	await expect(
		page.getByRole("button", { name: "Media", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Play", exact: true }),
	).toBeVisible();
	const after = await bridgeTool({ request, name: "get_project_state" });
	expect(after.revision).toBe(before.revision);
	expect(after.output).toEqual(before.output);
	await page.reload();
	await waitForBridge({ request, projectId });
	await dismissDialogs({ page });
	await expect(
		page.getByRole("combobox", { name: "Language", exact: true }),
	).toHaveValue("en");
	await expect(
		page.getByRole("button", { name: "Export", exact: true }),
	).toBeVisible();
	await page
		.getByRole("combobox", { name: "Language", exact: true })
		.selectOption("ko");
	await expect(
		page.getByRole("button", { name: "내보내기", exact: true }),
	).toBeVisible();
	await page.screenshot({ path: test.info().outputPath("korean-shell.png") });
});

test("unsupported saved language falls back to Korean", async ({
	page,
	request,
}) => {
	await page.addInitScript(() =>
		localStorage.setItem("opencut-locale", "invalid"),
	);
	await openNewProject({ page, request });
	await expect(
		page.getByRole("combobox", { name: "언어", exact: true }),
	).toHaveValue("ko");
	await expect(page.locator("html")).toHaveAttribute("lang", "ko");
});

test("language selector keeps navigation and typing keys out of editor shortcuts", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "단축키 보호", start: 0, duration: 3 },
	});
	const selector = page.getByRole("combobox", {
		name: "Language",
		exact: true,
	});
	await selector.focus();
	await page.keyboard.press("ArrowRight");
	const position = await bridgeTool<{ time: number }>({
		request,
		name: "get_current_playhead",
	});
	expect(position.output.time).toBe(0);
	await page.keyboard.press("k");
	await page.waitForTimeout(300);
	const afterTyping = await bridgeTool<{ time: number }>({
		request,
		name: "get_current_playhead",
	});
	expect(afterTyping.output.time).toBe(0);
});

test("detail panels, dialogs and the projects list follow the language", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request, locale: "ko" });
	const added = await bridgeTool({
		request,
		name: "add_text",
		input: { text: "자막", start: 0, duration: 2 },
	});
	await page
		.locator(`[data-element-id="${(added.output as { id: string }).id}"]`)
		.click();
	await expect(page.getByText("타이포그래피", { exact: true })).toBeVisible();
	await expect(
		page.getByRole("button", { name: "변형", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "요소 분할", exact: true }),
	).toBeVisible();

	await page.getByRole("button", { name: "프로젝트 메뉴" }).click();
	await page.getByRole("menuitem", { name: "단축키" }).click();
	await expect(
		page.getByRole("heading", { name: "키보드 단축키" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "기본값으로 재설정" }),
	).toBeVisible();
	await page.keyboard.press("Escape");

	await page.goto("/projects");
	await expect(page.getByText("모든 프로젝트", { exact: true })).toBeVisible();
	await expect(
		page.getByRole("button", { name: "프로젝트 백업 가져오기" }).first(),
	).toBeVisible();
	await page.screenshot({
		path: test.info().outputPath("korean-projects.png"),
	});
});
