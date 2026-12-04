import { expect, test } from "@playwright/test";
import { openNewProject } from "./helpers";

test("an existing Codex subscription connects from the header without starting login again", async ({
	page,
	request,
}) => {
	let logins = 0;
	await page.route("**/api/agent/cli/auth", (route) => {
		logins++;
		return route.abort();
	});
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI accounts", exact: true }).click();
	await page
		.getByRole("button", { name: "Connect Codex", exact: true })
		.click();
	await expect(
		page.getByRole("button", { name: "Using Codex", exact: true }),
	).toBeDisabled();
	await page.getByRole("button", { name: "Close", exact: true }).click();
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await expect(page.getByTestId("agent-chat-mode")).toHaveText(
		"Codex CLI (subscription)",
	);
	await expect(page.getByTestId("agent-chat-current-connection")).toContainText(
		"codex@example.test",
	);
	expect(logins).toBe(0);
});

test("login completes after closing account settings and changing asset tabs", async ({
	page,
	request,
}) => {
	let signedIn = false;
	await page.route("**/api/agent/config", (route) =>
		route.fulfill({
			json: {
				available: false,
				defaultProvider: null,
				providers: [],
				cli: { available: true, auth: "authenticated", models: [] },
				codex: {
					available: true,
					auth: signedIn ? "authenticated" : "signed_out",
					model: null,
					models: [],
					...(signedIn
						? { account: { email: "new@example.test", plan: "plus" } }
						: {}),
				},
			},
		}),
	);
	let release = () => {};
	let started = false;
	await page.route("**/api/agent/cli/auth", async (route) => {
		started = true;
		await new Promise<void>((resolve) => {
			release = resolve;
		});
		signedIn = true;
		await route.fulfill({
			contentType: "application/x-ndjson",
			body: '{"type":"done"}\n',
		});
	});
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await page.getByRole("button", { name: "AI accounts", exact: true }).click();
	await page
		.getByRole("button", { name: "Sign in to Codex", exact: true })
		.click();
	await expect.poll(() => started).toBe(true);
	await page.getByRole("button", { name: "Close", exact: true }).click();
	await page.getByRole("button", { name: "Media", exact: true }).click();
	release();
	await page.getByRole("button", { name: "AI accounts", exact: true }).click();
	await expect(page.getByTestId("account-codex")).toContainText(
		"new@example.test",
	);
	await expect(
		page.getByRole("button", { name: "Using Codex", exact: true }),
	).toBeDisabled();
	await page.screenshot({
		path: test.info().outputPath("header-accounts.png"),
	});
	await page.getByRole("button", { name: "Close", exact: true }).click();
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await expect(page.getByTestId("agent-chat-mode")).toHaveText(
		"Codex CLI (subscription)",
	);
});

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
	await page.getByRole("button", { name: "AI accounts", exact: true }).click();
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
	await page.getByRole("button", { name: "Close", exact: true }).click();
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await expect(page.getByTestId("agent-chat-mode")).toHaveText(
		"Codex CLI (subscription)",
	);
	await expect(page.getByTestId("agent-chat-current-connection")).toContainText(
		"signed-in@example.test",
	);
	await page.getByRole("button", { name: "AI accounts", exact: true }).click();
	await page
		.getByRole("button", { name: "Sign out and disconnect Codex", exact: true })
		.click();
	const dialog = page.getByRole("dialog", {
		name: "Sign out and disconnect Codex",
		exact: true,
	});
	await expect(dialog).toContainText("shared CLI account");
	await page.keyboard.press("Escape");
	await expect(dialog).not.toBeVisible();
	expect(actions).toEqual(["codex:login"]);
	await expect(
		page.getByRole("button", { name: "Using Codex", exact: true }),
	).toBeDisabled();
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
	await page.route("**/api/agent/config", (route) =>
		route.fulfill({
			json: {
				available: false,
				defaultProvider: null,
				providers: [],
				cli: { available: true, auth: "authenticated", models: [] },
				codex: { available: true, auth: "signed_out", model: null, models: [] },
			},
		}),
	);
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "AI accounts", exact: true }).click();
	await expect(page.getByTestId("account-codex")).toContainText(
		"No connected account",
	);
	await page
		.getByRole("button", { name: "Sign in to Codex", exact: true })
		.click();
	// Real auth endpoint + fake CLI, no credentials or model request.
	await expect(
		page.getByRole("link", { name: "Open sign-in page" }),
	).toHaveAttribute("href", "https://auth.openai.com/codex/device");
	await expect(page.getByTestId("cli-accounts")).toContainText("ABCD-1234");
	await page.getByRole("button", { name: "Close", exact: true }).click();
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	await expect(
		page.getByRole("textbox", { name: "Message to the AI" }),
	).toBeDisabled();
	await page.getByRole("button", { name: "AI accounts", exact: true }).click();
	await expect(
		page.getByRole("link", { name: "Open sign-in page" }),
	).toBeVisible();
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
