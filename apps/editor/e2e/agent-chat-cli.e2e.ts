import { expect, test } from "@playwright/test";
import { getTracks, openNewProject } from "./helpers";

/**
 * Chat in the editor through the Claude Code CLI (subscription mode). The
 * test server runs test/fake-claude.ts as the CLI: it streams stream-json
 * and edits the open project through the real MCP bridge, like the real CLI
 * with the opencut MCP server would.
 */
test("without an API key the chat uses the Claude CLI, edits and continues the session", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await expect(page.getByTestId("agent-chat-mode")).toHaveText(
		"Claude CLI (subscription)",
	);

	const input = page.getByRole("textbox", { name: "Message to the AI" });
	await input.fill("안녕하세요 자막");
	await input.press("Enter");

	await expect(page.locator('[data-chat-role="assistant"]').last()).toHaveText(
		"받음: 안녕하세요 자막 (resume=false)",
	);
	await expect(page.locator('[data-chat-role="tool"]')).toContainText(
		"add_text",
	);
	await expect(page.locator('[data-chat-role="tool"]')).toContainText("✎");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
	const tracks = await getTracks({ request });
	const texts = tracks.flatMap((track) => track.clips);
	expect(texts).toEqual([
		expect.objectContaining({ type: "text", text: "안녕하세요 자막" }),
	]);

	// The next message resumes the same CLI session.
	await input.fill("하나 더");
	await input.press("Enter");
	await expect(page.locator('[data-chat-role="assistant"]').last()).toHaveText(
		"받음: 하나 더 (resume=true)",
	);
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);

	// The CLI's edits are ordinary undo steps.
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
	await page.screenshot({ path: test.info().outputPath("chat-cli.png") });
});

test("stop ends a running CLI message", async ({ page, request }) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	const input = page.getByRole("textbox", { name: "Message to the AI" });
	await input.fill("[hang] 오래 걸리는 작업");
	await input.press("Enter");
	await expect(page.locator('[data-chat-role="assistant"]').last()).toHaveText(
		"생각 중",
	);
	await page.getByRole("button", { name: "Stop", exact: true }).click();
	await expect(page.locator('[data-chat-status="cancelled"]')).toBeVisible();

	// The CLI slot is free again: the next message runs.
	await input.fill("다음");
	await input.press("Enter");
	await expect(
		page.locator('[data-chat-role="assistant"]').last(),
	).toContainText("받음: 다음");
});
