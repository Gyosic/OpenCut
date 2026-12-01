import { expect, test } from "@playwright/test";
import { openNewProject } from "./helpers";

test("accounts are identified, device login refreshes identity and logout requires confirmation", async ({
	page,
	request,
}) => {
	let email: string | null = null;
	await page.route("**/api/agent/config", (route) =>
		route.fulfill({
			json: {
				available: false,
				defaultProvider: null,
				providers: [],
				cli: {
					available: true,
					auth: "authenticated",
					account: { email: "claude@example.test", plan: "max" },
				},
				codex: {
					available: true,
					auth: email ? "authenticated" : "signed_out",
					model: null,
					models: [],
					...(email ? { account: { email, plan: "plus" } } : {}),
				},
			},
		}),
	);
	const actions: string[] = [];
	await page.route("**/api/agent/cli/auth", async (route) => {
		const body = route.request().postDataJSON();
		actions.push(`${body.provider}:${body.action}`);
		email = body.action === "login" ? "signed-in@example.test" : null;
		await route.fulfill({
			contentType: "application/x-ndjson",
			body: `${JSON.stringify({ type: "done" })}\n`,
		});
	});
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await page
		.getByText("Connection, account and model settings", { exact: true })
		.click();
	await expect(page.getByTestId("account-claude")).toContainText(
		"claude@example.test · max",
	);
	await expect(page.getByTestId("account-codex")).toContainText(
		"No connected account",
	);
	await page
		.getByRole("button", { name: "Sign in to Codex", exact: true })
		.click();
	await expect(page.getByTestId("account-codex")).toContainText(
		"signed-in@example.test · plus",
	);
	await page
		.getByRole("button", { name: "Sign out and disconnect Codex", exact: true })
		.click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("shared CLI account");
	await page.keyboard.press("Escape");
	await expect(dialog).not.toBeVisible();
	expect(actions).toEqual(["codex:login"]);
	await page
		.getByRole("button", { name: "Sign out and disconnect Codex", exact: true })
		.click();
	await dialog
		.getByRole("button", { name: "Sign out and disconnect", exact: true })
		.click();
	await expect(page.getByTestId("account-codex")).toContainText(
		"No connected account",
	);
	expect(actions).toEqual(["codex:login", "codex:logout"]);
});

test("official CLI sign-in prompts are shown in the editor and can be cancelled", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await page
		.getByText("Connection, account and model settings", { exact: true })
		.click();
	await expect(page.getByTestId("account-codex")).toContainText(
		"codex@example.test",
	);
	await page
		.getByRole("button", { name: "Sign in to Codex", exact: true })
		.click();
	// Real auth endpoint + fake CLI, no credentials or model request.
	await expect(
		page.getByRole("link", { name: "Open sign-in page" }),
	).toHaveAttribute("href", "https://auth.openai.com/codex/device");
	await expect(page.getByTestId("cli-accounts")).toContainText("ABCD-1234");
	await expect(
		page.getByRole("button", { name: "Send", exact: true }),
	).toBeDisabled();
	const busy = await request.post("/api/agent/cli/turn", {
		data: { provider: "codex", message: "blocked during login" },
	});
	expect(await busy.text()).toContain('"code":"BUSY"');
	await page.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(
		page.getByRole("link", { name: "Open sign-in page" }),
	).toHaveCount(0);
	await page.screenshot({
		path: test.info().outputPath("account-controls.png"),
	});
});
