import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, openNewProject } from "./helpers";

const statusButton = (page: Page) => page.locator("[data-agent-connection]");

test("header shows bridge state, AI activity and lets a tab take the bridge back", async ({
	page,
	context,
	request,
}) => {
	await openNewProject({ page, request });
	await expect(statusButton(page)).toHaveAttribute(
		"data-agent-connection",
		"connected",
	);

	// An AI edit shows up in the activity list.
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "상태 표시", start: 0, duration: 2 },
	});
	await bridgeTool({
		request,
		name: "split_clip",
		input: { clipId: "missing", time: 1 },
	});
	await statusButton(page).click();
	const activity = page.getByTestId("agent-activity");
	// openNewProject itself called get_project_state while waiting for the bridge.
	await expect(activity.locator("li")).toHaveCount(3);
	await expect(activity.locator("li").first()).toContainText("split_clip");
	await expect(activity.locator("li").first()).toContainText("NOT_FOUND");
	await expect(activity.locator("li").nth(1)).toContainText("add_text");
	await expect(activity.locator("li").nth(2)).toContainText(
		"get_project_state",
	);
	await expect(page.getByTestId("agent-providers")).not.toHaveText("…");
	await page.keyboard.press("Escape");

	// A second tab takes over; the first one says so.
	const second = await context.newPage();
	await openNewProject({ page: second, request });
	await expect(statusButton(page)).toHaveAttribute(
		"data-agent-connection",
		"superseded",
	);
	await expect(statusButton(second)).toHaveAttribute(
		"data-agent-connection",
		"connected",
	);

	// "Use this tab" moves the bridge back to the first tab.
	await statusButton(page).click();
	await page.getByRole("button", { name: "Use this tab" }).click();
	await expect(statusButton(page)).toHaveAttribute(
		"data-agent-connection",
		"connected",
	);
	await expect(statusButton(second)).toHaveAttribute(
		"data-agent-connection",
		"superseded",
	);
	const state = await bridgeTool<{ projectId: string }>({
		request,
		name: "get_project_state",
	});
	expect(page.url()).toContain(state.output.projectId);
});
