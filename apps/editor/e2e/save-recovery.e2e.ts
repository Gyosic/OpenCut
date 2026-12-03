import { expect, test, type Page } from "@playwright/test";
import {
	bridgeTool,
	getTracks,
	openNewProject,
	waitForBridge,
} from "./helpers";

/** Makes project writes fail (as if storage were full) until restored. */
const failProjectWrites = (page: Page, fail: boolean) =>
	page.evaluate((on) => {
		const proto = IDBObjectStore.prototype as IDBObjectStore & {
			__put?: IDBObjectStore["put"];
		};
		proto.__put ??= proto.put;
		const original = proto.__put;
		proto.put = on
			? function (
					this: IDBObjectStore,
					...args: Parameters<IDBObjectStore["put"]>
				) {
					if (this.name === "projects")
						throw new DOMException("Storage is full", "QuotaExceededError");
					return original.apply(this, args);
				}
			: original;
	}, fail);

const textCount = async (request: Parameters<typeof getTracks>[0]["request"]) =>
	(await getTracks({ request }))
		.flatMap((track) => track.clips as Array<{ type: string }>)
		.filter((clip) => clip.type === "text").length;

/**
 * T6.4 (D-045): autosave status is visible, a failed save is retried and
 * can be retried by hand, a session that ended with unsaved changes is
 * reported on reopen, and a second tab on the same project is warned.
 */
test("autosave status, failure retry, unsaved notice and second tab", async ({
	page,
	request,
	context,
}) => {
	test.setTimeout(180_000);
	const projectId = await openNewProject({ page, request });
	const status = page.getByTestId("save-status");

	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "Saved one", start: 0, duration: 1 },
	});
	await expect(status).toHaveAttribute("data-state", "saved");
	await expect(status).toContainText("Saved");

	// Storage fails: the header shows it and keeps retrying; Retry fixes it.
	await failProjectWrites(page, true);
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "Retried", start: 1, duration: 1 },
	});
	await expect(status).toHaveAttribute("data-state", "error");
	await expect(status).toContainText("Save failed");
	await failProjectWrites(page, false);
	await status.getByRole("button", { name: "Retry" }).click();
	await expect(status).toHaveAttribute("data-state", "saved");

	// "Crash": the next change cannot be saved before the tab goes away.
	await failProjectWrites(page, true);
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "Lost", start: 2, duration: 1 },
	});
	await expect(status).toHaveAttribute("data-state", "error");
	await page.close({ runBeforeUnload: false });

	const reopened = await context.newPage();
	await reopened.goto(`/editor/${projectId}`);
	await waitForBridge({ request, projectId });
	const notice = reopened.getByTestId("unsaved-notice");
	await expect(notice).toBeVisible();
	await expect(notice).toContainText("last session ended before saving");
	// Opened at the last autosave: the two saved texts, not the lost one.
	expect(await textCount(request)).toBe(2);
	await notice.getByRole("button", { name: "Dismiss" }).click();
	await expect(notice).toHaveCount(0);
	// Reported once: a reload with everything saved shows nothing.
	await reopened.reload();
	await waitForBridge({ request, projectId });
	await expect(reopened.getByTestId("save-status")).toBeVisible();
	await expect(reopened.getByTestId("unsaved-notice")).toHaveCount(0);

	// Same project in a second tab: both tabs warn until one closes.
	const second = await context.newPage();
	await second.goto(`/editor/${projectId}`);
	await expect(second.getByTestId("multi-tab-warning")).toBeVisible({
		timeout: 30_000,
	});
	await expect(reopened.getByTestId("multi-tab-warning")).toBeVisible();
	await second.close();
	await expect(reopened.getByTestId("multi-tab-warning")).toHaveCount(0);
});
