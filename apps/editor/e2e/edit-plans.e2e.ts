import { expect, type Page, test } from "@playwright/test";
import { bridgeTool, openNewProject } from "./helpers";

/**
 * Edit plans as an MCP client uses them: the AI proposes a plan through the
 * bridge, the user reviews it in the header AI popover and applies, rolls
 * back or refreshes it there.
 */
const aiButton = (page: Page) => page.locator("[data-agent-connection]");

async function addCaptions(
	request: Parameters<typeof bridgeTool>[0]["request"],
) {
	const ids: string[] = [];
	for (const [text, start] of [
		["첫 자막", 0],
		["둘째 자막", 3],
	] as const) {
		const added = await bridgeTool<{ id: string }>({
			request,
			name: "add_text",
			input: { text, start, duration: 2 },
		});
		ids.push(added.output.id);
	}
	return ids;
}

test("an AI-proposed plan is reviewed, applied and rolled back in the editor", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	const [first] = await addCaptions(request);
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	const revision = (await bridgeTool({ request, name: "get_project_state" }))
		.revision;

	const created = await bridgeTool<{
		planId: string;
		preview: { removed: Array<{ id: string }> };
	}>({
		request,
		name: "create_edit_plan",
		input: {
			title: "첫 자막 삭제",
			rationale: "사용자가 첫 자막을 지워 달라고 함",
			steps: [
				{ tool: "delete_clips", input: { clipIds: [first] }, note: "0~2초" },
			],
		},
	});
	expect(created.ok).toBe(true);
	expect(created.output.preview.removed.map((clip) => clip.id)).toEqual([
		first,
	]);
	// Proposing changes nothing.
	expect(created.revision).toBe(revision);
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	await expect(aiButton(page)).toHaveAttribute("data-agent-draft-plans", "1");

	await aiButton(page).click();
	const card = page.getByTestId("edit-plan");
	await expect(card).toHaveAttribute("data-plan-state", "draft");
	await expect(card.getByTestId("edit-plan-summary")).toContainText(
		"Removed 1",
	);
	await page.screenshot({
		path: test.info().outputPath("edit-plan-draft.png"),
	});
	await card.getByRole("button", { name: "Apply" }).click();

	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
	await expect(card).toHaveAttribute("data-plan-state", "applied");
	await expect(aiButton(page)).toHaveAttribute("data-agent-draft-plans", "0");

	await card.getByRole("button", { name: "Roll back" }).click();
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	await expect(card).toHaveAttribute("data-plan-state", "rolled_back");

	const listed = await bridgeTool<{
		plans: Array<{ planId: string; status: string }>;
	}>({ request, name: "list_edit_plans" });
	expect(listed.output.plans).toEqual([
		expect.objectContaining({
			planId: created.output.planId,
			status: "rolled_back",
		}),
	]);
});

test("a plan made stale by a later edit must be previewed again before applying", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	const [first] = await addCaptions(request);
	const created = await bridgeTool<{ planId: string }>({
		request,
		name: "create_edit_plan",
		input: {
			title: "첫 자막 삭제",
			steps: [{ tool: "delete_clips", input: { clipIds: [first] } }],
		},
	});

	// The timeline changes after the plan was previewed.
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "새 자막", start: 6, duration: 1 },
	});
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(3);

	const viaMcp = await bridgeTool({
		request,
		name: "apply_edit_plan",
		input: { planId: created.output.planId },
	});
	expect(viaMcp.ok).toBe(false);
	expect(viaMcp.error?.code).toBe("STALE_REVISION");

	await aiButton(page).click();
	const card = page.getByTestId("edit-plan");
	await card.getByRole("button", { name: "Apply" }).click();
	await expect(card.getByRole("alert")).toContainText("STALE_REVISION");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(3);

	await card.getByRole("button", { name: "Preview again" }).click();
	await card.getByRole("button", { name: "Apply" }).click();
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	await expect(card).toHaveAttribute("data-plan-state", "applied");
});

test("a draft plan can be applied from the chat panel", async ({
	page,
	request,
}) => {
	await openNewProject({ page, request });
	const [first] = await addCaptions(request);
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	await bridgeTool({
		request,
		name: "create_edit_plan",
		input: {
			title: "첫 자막 삭제",
			steps: [
				{ tool: "delete_clips", input: { clipIds: [first] }, note: "0~2초" },
			],
		},
	});

	// The chat shows the waiting plan under its input, even without a provider.
	await page.getByRole("button", { name: "AI chat", exact: true }).click();
	const pending = page.getByTestId("chat-draft-plans");
	await expect(pending).toContainText("첫 자막 삭제");
	await expect(pending).toContainText("Removed 1");
	await pending.getByRole("button", { name: "Apply" }).click();

	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
	// Applied plans leave the chat list; the header popover keeps the history.
	await expect(pending).toHaveCount(0);
	await expect(aiButton(page)).toHaveAttribute("data-agent-draft-plans", "0");
});
