import { describe, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import { SaveManager, type SaveStatus } from "@/core/managers/save-manager";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setup({ failTimes = 0 }: { failTimes?: number } = {}) {
	let projectId = "p1";
	let failures = failTimes;
	const saves: string[] = [];
	const storage = new Map<string, string>();
	const editor = {
		scenes: { subscribe: () => () => {} },
		timeline: { subscribe: () => () => {} },
		project: {
			getActiveOrNull: () => ({ metadata: { id: projectId } }),
			getIsLoading: () => false,
			getMigrationState: () => ({ isMigrating: false }),
			saveCurrentProject: async ({
				throwOnError,
			}: {
				throwOnError?: boolean;
			}) => {
				expect(throwOnError).toBe(true);
				if (failures > 0) {
					failures--;
					throw new Error("QuotaExceededError");
				}
				saves.push(projectId);
			},
		},
	} as unknown as EditorCore;
	const save = new SaveManager(editor, {
		debounceMs: 5,
		retryDelaysMs: [10, 20],
		now: () => 1_000,
		storage: {
			getItem: (key) => storage.get(key) ?? null,
			setItem: (key, value) => void storage.set(key, value),
			removeItem: (key) => void storage.delete(key),
		},
	});
	const states: SaveStatus["state"][] = [];
	save.subscribe(() => states.push(save.getStatus().state));
	return {
		save,
		saves,
		storage,
		states,
		switchTo: (id: string) => {
			projectId = id;
		},
	};
}

describe("SaveManager (T6.4)", () => {
	test("pending → saving → saved, marker written then cleared", async () => {
		const { save, saves, storage, states } = setup();
		save.markDirty();
		expect(save.getStatus().state).toBe("pending");
		expect(JSON.parse(storage.get("opencut-unsaved:p1") ?? "{}")).toEqual({
			since: 1_000,
		});
		await wait(30);
		expect(saves).toEqual(["p1"]);
		expect(save.getStatus()).toEqual({ state: "saved", savedAt: 1_000 });
		expect(states).toEqual(["pending", "saving", "saved"]);
		expect(storage.has("opencut-unsaved:p1")).toBe(false);
	});

	test("a failed save stays dirty, reports the error and retries", async () => {
		const { save, saves, storage } = setup({ failTimes: 2 });
		save.markDirty();
		await wait(8);
		expect(save.getStatus()).toMatchObject({
			state: "error",
			message: "QuotaExceededError",
			attempts: 1,
			retryInMs: 10,
		});
		expect(save.getIsDirty()).toBe(true);
		// The marker stays while the changes are not saved.
		expect(storage.has("opencut-unsaved:p1")).toBe(true);
		await wait(15);
		expect(save.getStatus()).toMatchObject({ state: "error", attempts: 2 });
		await wait(40);
		expect(saves).toEqual(["p1"]);
		expect(save.getStatus().state).toBe("saved");
		expect(storage.has("opencut-unsaved:p1")).toBe(false);
	});

	test("retryNow saves immediately after a failure", async () => {
		const { save, saves } = setup({ failTimes: 1 });
		save.markDirty();
		await wait(8);
		expect(save.getStatus().state).toBe("error");
		await save.retryNow();
		expect(saves).toEqual(["p1"]);
		expect(save.getStatus().state).toBe("saved");
	});

	test("flushPending saves only when something is waiting", async () => {
		const { save, saves } = setup();
		await save.flushPending();
		expect(saves).toEqual([]);
		save.markDirty();
		await save.flushPending();
		expect(saves).toEqual(["p1"]);
	});

	test("an unsaved marker from an earlier session is reported once", () => {
		const { save, storage } = setup();
		storage.set("opencut-unsaved:p2", JSON.stringify({ since: 500 }));
		expect(save.takeUnsavedMarker({ projectId: "p1" })).toBeNull();
		expect(save.takeUnsavedMarker({ projectId: "p2" })).toEqual({
			projectId: "p2",
			since: 500,
		});
		expect(save.takeUnsavedMarker({ projectId: "p2" })).toBeNull();
	});

	test("this session's own marker is not mistaken for a crash", () => {
		const { save } = setup();
		save.markDirty();
		expect(save.takeUnsavedMarker({ projectId: "p1" })).toBeNull();
	});

	test("paused saves ignore changes unless forced", async () => {
		const { save, saves, storage } = setup();
		save.pause();
		save.markDirty();
		expect(storage.size).toBe(0);
		save.markDirty({ force: true });
		save.resume();
		await wait(30);
		expect(saves).toEqual(["p1"]);
	});
});
