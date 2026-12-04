import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";

/**
 * The built-in chat runs the agent loop in the browser against
 * /api/agent/turn. These tests replace that endpoint (and /config) with
 * scripted model turns, so the real editor, registry and command history run
 * without any paid API call.
 */
async function mockConfig({
	page,
	available,
}: {
	page: Page;
	available: boolean;
}) {
	await page.route("**/api/agent/config", (route) =>
		route.fulfill({
			json: available
				? {
						available: true,
						defaultProvider: "anthropic",
						providers: [{ id: "anthropic", model: "mock" }],
					}
				: { available: false, defaultProvider: null, providers: [] },
		}),
	);
}

const openChat = (page: Page) =>
	page.getByRole("button", { name: "AI chat", exact: true }).click();

async function textClipCount(
	request: Parameters<typeof getTracks>[0]["request"],
) {
	const tracks = await getTracks({ request });
	return tracks
		.filter((track) => track.type === "text")
		.reduce((sum, track) => sum + track.clips.length, 0);
}

test("without an API provider the chat explains how to connect", async ({
	page,
	request,
}) => {
	await mockConfig({ page, available: false });
	await openNewProject({ page, request });
	await openChat(page);
	await expect(page.getByTestId("agent-chat-unavailable")).toContainText(
		"ANTHROPIC_API_KEY",
	);
	await expect(
		page.getByRole("textbox", { name: "Message to the AI" }),
	).toBeDisabled();
});

test("a chat request edits the timeline through the agent loop and undoes with Ctrl+Z", async ({
	page,
	request,
}) => {
	await mockConfig({ page, available: true });
	const bodies: Array<{ messages: Array<Record<string, unknown>> }> = [];
	await page.route("**/api/agent/turn", (route) => {
		const body = route.request().postDataJSON();
		bodies.push(body);
		if (bodies.length === 1) {
			return route.fulfill({
				json: {
					provider: "anthropic",
					model: "mock",
					text: "자막을 추가할게요.",
					toolCalls: [
						{
							id: "call-1",
							name: "add_text",
							input: { text: "안녕하세요", start: 0, duration: 5 },
						},
					],
					stopReason: "tool_use",
				},
			});
		}
		return route.fulfill({
			json: {
				provider: "anthropic",
				model: "mock",
				text: "0~5초에 '안녕하세요' 자막을 넣었습니다.",
				toolCalls: [],
				stopReason: "end_turn",
			},
		});
	});
	await openNewProject({ page, request });
	await openChat(page);

	const input = page.getByRole("textbox", { name: "Message to the AI" });
	await input.fill("0~5초에 '안녕하세요' 자막 넣어줘");
	await input.press("Enter");

	await expect(page.locator('[data-chat-role="assistant"]').last()).toHaveText(
		"0~5초에 '안녕하세요' 자막을 넣었습니다.",
	);
	await expect(page.locator('[data-chat-role="tool"]')).toContainText(
		"add_text",
	);
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
	expect(await textClipCount(request)).toBe(1);

	// The second model request carried the real tool result.
	expect(bodies).toHaveLength(2);
	const toolResults = bodies[1].messages.at(-1) as {
		role: string;
		results: Array<{ toolCallId: string; content: string; isError: boolean }>;
	};
	expect(toolResults.role).toBe("tool_results");
	expect(toolResults.results[0].toolCallId).toBe("call-1");
	expect(toolResults.results[0].isError).toBe(false);
	expect(JSON.parse(toolResults.results[0].content).ok).toBe(true);
	// No API key or secret travels from the browser.
	expect(JSON.stringify(bodies)).not.toMatch(/api[_-]?key/i);

	// The AI edit is an ordinary undo step.
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(0);
	await page.screenshot({ path: test.info().outputPath("agent-chat.png") });
});

test("stop cancels a pending model request without editing", async ({
	page,
	request,
}) => {
	await mockConfig({ page, available: true });
	let requested = 0;
	await page.route("**/api/agent/turn", async (route) => {
		requested++;
		// Never answer; the browser aborts the request when the user stops.
		await new Promise((resolve) => setTimeout(resolve, 20_000));
		await route.abort().catch(() => {});
	});
	await openNewProject({ page, request });
	await openChat(page);
	const before = await bridgeTool({ request, name: "get_project_state" });

	const input = page.getByRole("textbox", { name: "Message to the AI" });
	await input.fill("자막 넣어줘");
	await input.press("Enter");
	await expect(page.getByRole("status")).toHaveText("Working…");
	await page.getByRole("button", { name: "Stop", exact: true }).click();

	await expect(page.locator('[data-chat-status="cancelled"]')).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Send", exact: true }),
	).toBeVisible();
	expect(requested).toBe(1);
	const after = await bridgeTool({ request, name: "get_project_state" });
	expect(after.revision).toBe(before.revision);
});
