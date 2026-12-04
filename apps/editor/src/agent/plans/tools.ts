import { z } from "zod";
import type { EditorCore } from "@/core";
import { AgentToolError, type AgentErrorCode } from "../errors";
import type { AgentToolRegistry } from "../registry";
import { requireProject } from "../state";
import { defineHistoryTool, defineReadTool, type AnyAgentTool } from "../types";
import { diffTimelines, snapshotTimeline, type TimelineDiff } from "./diff";
import { describePlan, type EditPlan, useEditPlanStore } from "./store";

const planIdInput = z
	.object({ planId: z.string().min(1).describe("Id from create_edit_plan") })
	.strict();

let nextPlanNumber = 1;

function activeProjectId({ editor }: { editor: EditorCore }): string {
	return requireProject({ editor }).metadata.id;
}

function findPlan({
	editor,
	planId,
}: {
	editor: EditorCore;
	planId: string;
}): EditPlan {
	const projectId = activeProjectId({ editor });
	const plan = useEditPlanStore
		.getState()
		.plans.find(
			(entry) =>
				entry.id === planId &&
				entry.projectId === projectId &&
				entry.sceneId === editor.scenes.getActiveScene().id,
		);
	if (!plan) {
		throw new AgentToolError({
			code: "NOT_FOUND",
			message: `No edit plan "${planId}" in the open project. Call list_edit_plans.`,
		});
	}
	return plan;
}

/**
 * Where the applied plan sits in undo history. Users can undo/redo a plan
 * with Ctrl+Z too, so this is derived from the history, not stored.
 */
export function planHistoryState({
	editor,
	plan,
}: {
	editor: EditorCore;
	plan: EditPlan;
}):
	| "draft"
	| "applied"
	| "applied_with_later_edits"
	| "undone"
	| "rolled_back" {
	if (plan.status === "draft") return "draft";
	if (plan.status === "rolled_back") return "rolled_back";
	if (plan.command && editor.command.peekUndo() === plan.command)
		return "applied";
	if (plan.command && editor.command.peekRedo() === plan.command)
		return "undone";
	return "applied_with_later_edits";
}

function runPreview({
	editor,
	registry,
	title,
	steps,
}: {
	editor: EditorCore;
	registry: AgentToolRegistry;
	title: string;
	steps: EditPlan["steps"];
}): TimelineDiff {
	const before = snapshotTimeline({ editor });
	const preview = registry.previewEditBatch({
		editor,
		label: title,
		calls: steps.map((step) => ({ name: step.tool, input: step.input })),
		inspect: () => snapshotTimeline({ editor }),
	});
	if (!preview.ok) {
		const error = preview.error ?? {
			code: "INTERNAL",
			message: "Preview failed",
		};
		throw new AgentToolError({
			code: error.code as AgentErrorCode,
			message: `Step ${(preview.failedIndex ?? 0) + 1} failed: ${error.message}`,
			details: { failedIndex: preview.failedIndex, ...(error.details ?? {}) },
		});
	}
	return diffTimelines({ before, after: preview.result ?? before });
}

function withState({ editor, plan }: { editor: EditorCore; plan: EditPlan }) {
	return {
		...describePlan({ plan }),
		historyState: planHistoryState({ editor, plan }),
		revision: editor.command.getRevision(),
	};
}

/**
 * Edit plan tools (T2.9). A plan is a list of edit tool calls with a
 * rationale. It is dry-run when created so the user (and the model) can see
 * exactly what would change, applied as ONE undo step, and rolled back while
 * it is still the latest edit.
 */
export function createEditPlanTools({
	registry,
}: {
	registry: AgentToolRegistry;
}): AnyAgentTool[] {
	const createPlan = defineReadTool({
		name: "create_edit_plan",
		description:
			"Propose a multi-step or destructive edit WITHOUT changing the timeline. The steps (edit tool calls, run in order like apply_edit_batch) are dry-run and the result is returned as a preview: clips added, removed and changed, and the duration before/after. Show the user the preview and apply only after they agree. The plan also appears in the editor, where the user can apply or discard it.",
		input: z
			.object({
				title: z.string().min(1).max(120).describe("Short name of the change"),
				rationale: z
					.string()
					.max(2000)
					.optional()
					.describe("Why these edits, in the user's language"),
				steps: z
					.array(
						z
							.object({
								tool: z
									.string()
									.min(1)
									.describe("Edit tool name, e.g. remove_time_range"),
								input: z.record(z.string(), z.unknown()),
								note: z.string().max(300).optional(),
							})
							.strict(),
					)
					.min(1)
					.max(50),
			})
			.strict(),
		run: ({ editor, input }) => {
			const projectId = activeProjectId({ editor });
			const preview = runPreview({
				editor,
				registry,
				title: input.title,
				steps: input.steps,
			});
			const plan: EditPlan = {
				id: `plan-${nextPlanNumber++}`,
				projectId,
				sceneId: editor.scenes.getActiveScene().id,
				title: input.title,
				...(input.rationale ? { rationale: input.rationale } : {}),
				steps: input.steps,
				status: "draft",
				createdAt: Date.now(),
				previewRevision: editor.command.getRevision(),
				preview,
			};
			useEditPlanStore.getState().add(plan);
			return withState({ editor, plan });
		},
	});

	const previewPlan = defineReadTool({
		name: "preview_edit_plan",
		description:
			"Dry-run a draft plan again against the current timeline (e.g. after the user edited) and return the fresh preview. apply_edit_plan requires the timeline to be unchanged since the last preview.",
		input: planIdInput,
		run: ({ editor, input }) => {
			const plan = findPlan({ editor, planId: input.planId });
			if (plan.status !== "draft") return withState({ editor, plan });
			const preview = runPreview({
				editor,
				registry,
				title: plan.title,
				steps: plan.steps,
			});
			const patch = { preview, previewRevision: editor.command.getRevision() };
			useEditPlanStore.getState().update(plan.id, patch);
			return withState({ editor, plan: { ...plan, ...patch } });
		},
	});

	const listPlans = defineReadTool({
		name: "list_edit_plans",
		description:
			"Edit plans of the open project (drafts, applied, rolled back), newest last, with their history state.",
		input: z.object({}).strict(),
		run: ({ editor }) => {
			const projectId = activeProjectId({ editor });
			return {
				plans: useEditPlanStore
					.getState()
					.plans.filter(
						(plan) =>
							plan.projectId === projectId &&
							plan.sceneId === editor.scenes.getActiveScene().id,
					)
					.map((plan) => ({
						planId: plan.id,
						title: plan.title,
						status: plan.status,
						historyState: planHistoryState({ editor, plan }),
						stepCount: plan.steps.length,
					})),
			};
		},
	});

	const applyPlan = defineHistoryTool({
		name: "apply_edit_plan",
		description:
			"Apply a draft plan as ONE transaction and ONE undo step. Fails with STALE_REVISION if the timeline changed since the plan was previewed (call preview_edit_plan, show the new preview, then apply). If any step fails nothing is changed.",
		input: planIdInput,
		run: ({ editor, input }) => {
			const plan = findPlan({ editor, planId: input.planId });
			if (plan.status !== "draft") {
				throw new AgentToolError({
					code: "CONFLICT",
					message: `Plan "${plan.id}" is already ${plan.status}`,
				});
			}
			let command: EditPlan["command"];
			const result = registry.executeEditBatch({
				editor,
				label: plan.title,
				calls: plan.steps.map((step) => ({
					name: step.tool,
					input: step.input,
				})),
				expectedRevision: plan.previewRevision,
				onCommand: (applied) => {
					command = applied;
				},
			});
			if (!result.ok) {
				const error = result.error ?? {
					code: "INTERNAL",
					message: "Apply failed",
				};
				throw new AgentToolError({
					code: error.code as AgentErrorCode,
					message:
						error.code === "STALE_REVISION"
							? "The timeline changed since this plan was previewed. Call preview_edit_plan and confirm the new preview with the user."
							: `Step ${(result.failedIndex ?? 0) + 1} failed: ${error.message}. Nothing was changed.`,
					details: { failedIndex: result.failedIndex },
				});
			}
			const patch: Partial<EditPlan> = {
				status: "applied",
				command,
				appliedRevision: result.revision,
			};
			useEditPlanStore.getState().update(plan.id, patch);
			return {
				...withState({ editor, plan: { ...plan, ...patch } }),
				outputs: result.outputs,
				changed: result.changed,
			};
		},
	});

	const rollbackPlan = defineHistoryTool({
		name: "rollback_edit_plan",
		description:
			"Revert an applied plan. Allowed only while the plan is still the latest edit in undo history; otherwise returns CONFLICT (later edits would be lost) and the user should undo step by step.",
		input: planIdInput,
		run: ({ editor, input }) => {
			const plan = findPlan({ editor, planId: input.planId });
			const state = planHistoryState({ editor, plan });
			if (state === "undone" || state === "rolled_back") {
				useEditPlanStore.getState().update(plan.id, { status: "rolled_back" });
				return withState({
					editor,
					plan: { ...plan, status: "rolled_back" },
				});
			}
			if (state !== "applied") {
				throw new AgentToolError({
					code: "CONFLICT",
					message:
						state === "draft"
							? `Plan "${plan.id}" has not been applied`
							: `Other edits were made after plan "${plan.id}". Rolling it back would discard them; undo step by step instead.`,
				});
			}
			editor.command.undo();
			useEditPlanStore.getState().update(plan.id, { status: "rolled_back" });
			return withState({ editor, plan: { ...plan, status: "rolled_back" } });
		},
	});

	const discardPlan = defineReadTool({
		name: "discard_edit_plan",
		description:
			"Delete a draft plan the user rejected. Does not touch the timeline.",
		input: planIdInput,
		run: ({ editor, input }) => {
			const plan = findPlan({ editor, planId: input.planId });
			if (plan.status !== "draft") {
				throw new AgentToolError({
					code: "CONFLICT",
					message: `Only draft plans can be discarded; "${plan.id}" is ${plan.status}`,
				});
			}
			useEditPlanStore.getState().remove(plan.id);
			return { planId: plan.id, discarded: true };
		},
	});

	return [
		createPlan,
		previewPlan,
		listPlans,
		applyPlan,
		rollbackPlan,
		discardPlan,
	];
}
