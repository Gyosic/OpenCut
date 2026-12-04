import { beforeEach, describe, expect, test } from "bun:test";
import { AddTrackCommand } from "@/commands/timeline";
import { createDefaultAgentToolRegistry } from "../..";
import {
	setupEditor,
	spans,
	tracksOf,
	videoClip,
} from "../../__tests__/fixtures";
import type { AgentToolResult } from "../../types";
import { useEditPlanStore } from "../store";

const registry = createDefaultAgentToolRegistry();

function setup() {
	return setupEditor({
		main: [
			videoClip({ id: "v1", start: 0, duration: 10 }),
			videoClip({ id: "v2", start: 10, duration: 5 }),
		],
	});
}

type Editor = ReturnType<typeof setup>;

function call(
	editor: Editor,
	name: string,
	input: Record<string, unknown> = {},
	expectedRevision?: number,
) {
	return registry.execute({ editor, call: { name, input }, expectedRevision });
}

function ok(result: AgentToolResult) {
	if (!result.ok)
		throw new Error(`${result.error.code}: ${result.error.message}`);
	return result.output as Record<string, unknown> & {
		planId: string;
		status: string;
		historyState: string;
		preview: {
			durationBefore: number;
			durationAfter: number;
			added: Array<{ id: string; start: number; end: number }>;
			removed: Array<{ id: string }>;
			changed: Array<{ id: string; after: Record<string, unknown> }>;
		};
	};
}

function errorCode(result: AgentToolResult) {
	if (result.ok) throw new Error("expected failure");
	return result.error.code;
}

const cutPlan = {
	title: "앞부분 2초 삭제",
	rationale: "인트로가 길어서",
	steps: [
		{
			tool: "remove_time_range",
			input: { start: 0, end: 2 },
			note: "0~2초 제거",
		},
	],
};

const mainSpans = (editor: Editor) => spans(tracksOf(editor).main.elements);

beforeEach(() => useEditPlanStore.getState().clear());

describe("edit plans", () => {
	test("create previews the change without touching the timeline or history", () => {
		const editor = setup();
		const revision = editor.command.getRevision();
		const before = mainSpans(editor);

		const plan = ok(call(editor, "create_edit_plan", cutPlan));

		expect(plan.status).toBe("draft");
		expect(plan.historyState).toBe("draft");
		expect(plan.preview.durationBefore).toBe(15);
		expect(plan.preview.durationAfter).toBe(13);
		expect(plan.preview.removed.map((clip) => clip.id)).toContain("v1");
		expect(
			plan.preview.added.length + plan.preview.changed.length,
		).toBeGreaterThan(0);
		// Nothing applied, nothing recorded.
		expect(mainSpans(editor)).toEqual(before);
		expect(editor.command.getRevision()).toBe(revision);
		expect(editor.command.canUndo()).toBe(false);
		expect(useEditPlanStore.getState().plans).toHaveLength(1);
	});

	test("apply runs the plan as one undo step; rollback reverts it", () => {
		const editor = setup();
		const before = mainSpans(editor);
		const { planId } = ok(call(editor, "create_edit_plan", cutPlan));

		const applied = ok(call(editor, "apply_edit_plan", { planId }));
		expect(applied.status).toBe("applied");
		expect(applied.historyState).toBe("applied");
		expect(mainSpans(editor)).toEqual([
			[0, 8],
			[8, 13],
		]);

		const rolledBack = ok(call(editor, "rollback_edit_plan", { planId }));
		expect(rolledBack.status).toBe("rolled_back");
		expect(mainSpans(editor)).toEqual(before);
		// Rollback is an undo, so it can be redone with Ctrl+Shift+Z.
		expect(editor.command.canRedo()).toBe(true);
	});

	test("the applied plan is a single Ctrl+Z step and its state follows history", () => {
		const editor = setup();
		const plan = ok(
			call(editor, "create_edit_plan", {
				title: "두 구간 삭제",
				steps: [
					{ tool: "remove_time_range", input: { start: 0, end: 2 } },
					{ tool: "remove_time_range", input: { start: 3, end: 4 } },
				],
			}),
		);
		ok(call(editor, "apply_edit_plan", { planId: plan.planId }));
		expect(plan.preview.durationAfter).toBe(12);
		expect(mainSpans(editor).at(-1)?.[1]).toBe(12);

		editor.command.undo();
		expect(mainSpans(editor).at(-1)?.[1]).toBe(15);
		const listed = ok(call(editor, "list_edit_plans")) as unknown as {
			plans: Array<{ planId: string; historyState: string }>;
		};
		expect(listed.plans[0].historyState).toBe("undone");
		// Rolling back an already-undone plan just records it.
		expect(
			ok(call(editor, "rollback_edit_plan", { planId: plan.planId })).status,
		).toBe("rolled_back");
	});

	test("apply is rejected when the timeline changed since the preview", () => {
		const editor = setup();
		const { planId } = ok(call(editor, "create_edit_plan", cutPlan));
		editor.command.execute({ command: new AddTrackCommand("text") });
		const before = mainSpans(editor);

		expect(errorCode(call(editor, "apply_edit_plan", { planId }))).toBe(
			"STALE_REVISION",
		);
		expect(mainSpans(editor)).toEqual(before);

		// A fresh preview makes it applicable again.
		ok(call(editor, "preview_edit_plan", { planId }));
		expect(ok(call(editor, "apply_edit_plan", { planId })).status).toBe(
			"applied",
		);
	});

	test("invalid steps are rejected at creation with the failing step", () => {
		const editor = setup();
		const result = call(editor, "create_edit_plan", {
			title: "bad",
			steps: [
				{ tool: "remove_time_range", input: { start: 0, end: 1 } },
				{ tool: "delete_clips", input: { clipIds: ["missing"] } },
			],
		});
		expect(errorCode(result)).toBe("NOT_FOUND");
		if (!result.ok) expect(result.error.details?.failedIndex).toBe(1);
		expect(useEditPlanStore.getState().plans).toHaveLength(0);
		expect(mainSpans(editor)).toEqual([
			[0, 10],
			[10, 15],
		]);

		expect(
			errorCode(
				call(editor, "create_edit_plan", {
					title: "read step",
					steps: [{ tool: "get_timeline", input: {} }],
				}),
			),
		).toBe("UNSUPPORTED");
		expect(
			errorCode(
				call(editor, "create_edit_plan", { title: "empty", steps: [] }),
			),
		).toBe("INVALID_INPUT");
	});

	test("rollback refuses when later edits would be lost", () => {
		const editor = setup();
		const { planId } = ok(call(editor, "create_edit_plan", cutPlan));
		ok(call(editor, "apply_edit_plan", { planId }));
		editor.command.execute({ command: new AddTrackCommand("text") });

		expect(errorCode(call(editor, "rollback_edit_plan", { planId }))).toBe(
			"CONFLICT",
		);
		expect(mainSpans(editor).at(-1)?.[1]).toBe(13);
	});

	test("plans can be applied once, discarded only as drafts, and are per project", () => {
		const editor = setup();
		const first = ok(call(editor, "create_edit_plan", cutPlan));
		ok(call(editor, "apply_edit_plan", { planId: first.planId }));
		expect(
			errorCode(call(editor, "apply_edit_plan", { planId: first.planId })),
		).toBe("CONFLICT");
		expect(
			errorCode(call(editor, "discard_edit_plan", { planId: first.planId })),
		).toBe("CONFLICT");

		const second = ok(call(editor, "create_edit_plan", cutPlan));
		const discarded: unknown = ok(
			call(editor, "discard_edit_plan", { planId: second.planId }),
		);
		expect(discarded).toEqual({
			planId: second.planId,
			discarded: true,
		});
		expect(
			errorCode(call(editor, "apply_edit_plan", { planId: second.planId })),
		).toBe("NOT_FOUND");

		// Another project does not see this project's plans.
		const other = setup();
		other.project.getActive().metadata.id = "another-project";
		expect(
			errorCode(call(other, "preview_edit_plan", { planId: first.planId })),
		).toBe("NOT_FOUND");
	});

	test("apply honours the caller's expectedRevision too", () => {
		const editor = setup();
		const { planId, revision } = ok(
			call(editor, "create_edit_plan", cutPlan),
		) as unknown as {
			planId: string;
			revision: number;
		};
		expect(
			errorCode(call(editor, "apply_edit_plan", { planId }, revision + 5)),
		).toBe("STALE_REVISION");
		expect(
			ok(call(editor, "apply_edit_plan", { planId }, revision)).status,
		).toBe("applied");
	});

	test("a failing step at apply time changes nothing", () => {
		const editor = setup();
		const { planId } = ok(
			call(editor, "create_edit_plan", {
				title: "split then delete",
				steps: [
					{ tool: "split_clip", input: { clipId: "v2", time: 12 } },
					{ tool: "delete_clips", input: { clipIds: ["v1"] } },
				],
			}),
		);
		// v1 disappears through a path that does not bump the revision, so the
		// stale check passes but the step fails inside the transaction.
		const main = tracksOf(editor).main;
		main.elements = main.elements.filter((element) => element.id !== "v1");
		const before = mainSpans(editor);
		const revision = editor.command.getRevision();

		expect(errorCode(call(editor, "apply_edit_plan", { planId }))).toBe(
			"NOT_FOUND",
		);
		expect(mainSpans(editor)).toEqual(before);
		expect(editor.command.getRevision()).toBe(revision);
		expect(useEditPlanStore.getState().plans[0].status).toBe("draft");
	});
});
