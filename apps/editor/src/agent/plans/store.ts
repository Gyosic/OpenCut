import { create } from "zustand";
import type { Command } from "@/commands/base-command";
import type { TimelineDiff } from "./diff";

export interface EditPlanStep {
	tool: string;
	input: Record<string, unknown>;
	note?: string;
}

export type EditPlanStatus = "draft" | "applied" | "rolled_back";

export interface EditPlan {
	id: string;
	projectId: string;
	sceneId: string;
	title: string;
	rationale?: string;
	steps: EditPlanStep[];
	status: EditPlanStatus;
	createdAt: number;
	/** Revision the preview was computed at; apply requires it to be current. */
	previewRevision: number;
	preview: TimelineDiff;
	/** History entry of the applied plan, for rollback. Never serialized. */
	command?: Command;
	appliedRevision?: number;
}

export const MAX_PLANS = 20;

interface EditPlanState {
	plans: EditPlan[];
	add: (plan: EditPlan) => void;
	update: (id: string, patch: Partial<EditPlan>) => void;
	remove: (id: string) => void;
	clear: () => void;
}

/**
 * Edit plans of this editor tab, kept in memory (not in project data).
 * Shared by every registry instance so MCP, the chat and the header UI see
 * the same plans.
 */
export const useEditPlanStore = create<EditPlanState>()((set) => ({
	plans: [],
	add: (plan) =>
		set((state) => {
			const plans = [...state.plans, plan];
			// Drop the oldest finished plans first, then the oldest drafts.
			while (plans.length > MAX_PLANS) {
				const finished = plans.findIndex((entry) => entry.status !== "draft");
				plans.splice(finished >= 0 ? finished : 0, 1);
			}
			return { plans };
		}),
	update: (id, patch) =>
		set((state) => ({
			plans: state.plans.map((plan) =>
				plan.id === id ? { ...plan, ...patch } : plan,
			),
		})),
	remove: (id) =>
		set((state) => ({ plans: state.plans.filter((plan) => plan.id !== id) })),
	clear: () => set({ plans: [] }),
}));

/** JSON-safe view of a plan for tool output. */
export function describePlan({ plan }: { plan: EditPlan }) {
	return {
		planId: plan.id,
		sceneId: plan.sceneId,
		title: plan.title,
		...(plan.rationale ? { rationale: plan.rationale } : {}),
		status: plan.status,
		steps: plan.steps,
		previewRevision: plan.previewRevision,
		preview: plan.preview,
		...(plan.appliedRevision !== undefined
			? { appliedRevision: plan.appliedRevision }
			: {}),
	};
}
