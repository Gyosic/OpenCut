import { expect, test } from "@playwright/test";
import { openNewProject } from "./helpers";

test("select Codex and a model, edit via MCP, resume and reset when model changes", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await page
		.getByText("Connection, account and model settings", { exact: true })
		.click();
	await page.getByLabel("AI connection", { exact: true }).selectOption("codex");
	await expect(page.getByTestId("agent-chat-auth")).toHaveText(
		"Subscription login confirmed",
	);
	await page
		.getByLabel("Other model ID", { exact: true })
		.fill("test-codex-model");
	await page.getByRole("button", { name: "Select", exact: true }).click();
	await expect(page.getByLabel("Model", { exact: true })).toHaveValue(
		"test-codex-model",
	);
	const input = page.getByRole("textbox", { name: "Message to the AI" });
	await input.fill("코덱스 자막");
	await input.press("Enter");
	await expect(page.locator('[data-chat-role="assistant"]').last()).toHaveText(
		"Codex: 코덱스 자막 (resume=false, model=test-codex-model)",
	);
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
	await input.fill("다음 자막");
	await input.press("Enter");
	await expect(
		page.locator('[data-chat-role="assistant"]').last(),
	).toContainText("resume=true");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	await page.getByLabel("Model", { exact: true }).selectOption("");
	await expect(page.locator('[data-chat-role="assistant"]')).toHaveCount(0);
	await input.fill("새 모델");
	await input.press("Enter");
	await expect(page.locator('[data-chat-role="assistant"]').last()).toHaveText(
		"Codex: 새 모델 (resume=false, model=default)",
	);
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(3);
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	await page
		.getByText("Connection, account and model settings", { exact: true })
		.click();
	await page.screenshot({
		path: test.info().outputPath("codex-model-selection.png"),
	});
});

test("API provider and model selection reach the model request and clear prior history", async ({
	page,
	request,
}) => {
	await page.route("**/api/agent/config", (route) =>
		route.fulfill({
			json: {
				available: true,
				defaultProvider: "anthropic",
				providers: [
					{ id: "anthropic", model: "claude-test" },
					{ id: "openai-compatible", model: "openai-test" },
				],
			},
		}),
	);
	const bodies: Array<{
		provider: string;
		model?: string;
		messages: unknown[];
	}> = [];
	await page.route("**/api/agent/turn", (route) => {
		const body = route.request().postDataJSON();
		bodies.push(body);
		return route.fulfill({
			json: {
				provider: body.provider ?? "anthropic",
				model: body.model ?? "claude-test",
				text: "완료",
				toolCalls: [],
				stopReason: "end_turn",
			},
		});
	});
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await page
		.getByText("Connection, account and model settings", { exact: true })
		.click();
	const input = page.getByRole("textbox", { name: "Message to the AI" });
	await input.fill("first");
	await input.press("Enter");
	await expect(page.locator('[data-chat-role="assistant"]')).toHaveCount(1);
	await page
		.getByLabel("AI connection", { exact: true })
		.selectOption("api:openai-compatible");
	await page.getByLabel("Other model ID", { exact: true }).fill("custom-model");
	await page.getByRole("button", { name: "Select", exact: true }).click();
	await input.fill("second");
	await input.press("Enter");
	await expect(page.getByTestId("agent-chat-actual-model")).toHaveText(
		"Response model: custom-model",
	);
	expect(bodies[1]).toMatchObject({
		provider: "openai-compatible",
		model: "custom-model",
		messages: [{ role: "user", text: "second" }],
	});
});
