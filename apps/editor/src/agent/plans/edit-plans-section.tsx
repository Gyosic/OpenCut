"use client";

import { useState } from "react";
import { createDefaultAgentToolRegistry } from "@/agent";
import { useAgentBridgeStore } from "@/agent/bridge/bridge-store";
import { Button } from "@/components/ui/button";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/utils/ui";
import { type EditPlan, useEditPlanStore } from "./store";
import { planHistoryState } from "./tools";

const registry = createDefaultAgentToolRegistry();

const STATE_TEXT: Record<ReturnType<typeof planHistoryState>, MessageKey> = {
	draft: "planStateDraft",
	applied: "planStateApplied",
	applied_with_later_edits: "planStateLater",
	undone: "planStateUndone",
	rolled_back: "planStateRolledBack",
};

function seconds(value: number): string {
	return value.toFixed(1);
}

/** Runs a plan tool through the registry, exactly like the AI would. */
function runPlanTool({ name, planId }: { name: string; planId: string }) {
	const result = registry.execute({
		editor: EditorCore.getInstance(),
		call: { name, input: { planId } },
	});
	useAgentBridgeStore.getState().recordActivity({
		request: { type: "tool", name, input: { planId } },
		result: result as never,
	});
	return result;
}

export function PlanCard({
	plan,
	allowRepreview = true,
	showToolNames = true,
}: {
	plan: EditPlan;
	allowRepreview?: boolean;
	showToolNames?: boolean;
}) {
	const { t } = useI18n();
	const [error, setError] = useState<{ code: string; message: string } | null>(
		null,
	);
	const state = planHistoryState({ editor: EditorCore.getInstance(), plan });
	const { preview } = plan;
	const act = (name: string) => {
		const result = runPlanTool({ name, planId: plan.id });
		setError(result.ok ? null : result.error);
	};

	return (
		<li
			className="space-y-1.5 rounded-md border p-2"
			data-testid="edit-plan"
			data-plan-id={plan.id}
			data-plan-state={state}
		>
			<div className="flex items-baseline justify-between gap-2">
				<span className="text-sm font-medium">{plan.title}</span>
				<span className="text-muted-foreground shrink-0 text-xs">
					{t(STATE_TEXT[state])}
				</span>
			</div>
			{plan.rationale && (
				<p className="text-muted-foreground text-xs">{plan.rationale}</p>
			)}
			<ol className="list-decimal space-y-0.5 pl-4 text-xs">
				{plan.steps.map((step, index) => (
					// Steps never reorder; the index is a stable key.
					// biome-ignore lint/suspicious/noArrayIndexKey: fixed list
					<li key={index}>
						{showToolNames && <span className="font-mono">{step.tool}</span>}
						{step.note && (
							<span className="text-muted-foreground">
								{showToolNames ? " · " : ""}
								{step.note}
							</span>
						)}
					</li>
				))}
			</ol>
			<p className="text-xs" data-testid="edit-plan-summary">
				{t("planSummary", {
					removed: preview.removed.length,
					added: preview.added.length,
					changed: preview.changed.length,
				})}
				{" · "}
				{t("planDuration", {
					before: seconds(preview.durationBefore),
					after: seconds(preview.durationAfter),
				})}
			</p>
			{error && (
				<p className="text-destructive text-xs" role="alert">
					{t("planFailed", { code: error.code, message: error.message })}
				</p>
			)}
			<div className="flex gap-1.5">
				{state === "draft" && (
					<>
						<Button size="sm" onClick={() => act("apply_edit_plan")}>
							{t("planApply")}
						</Button>
						{allowRepreview && error?.code === "STALE_REVISION" && (
							<Button
								size="sm"
								variant="secondary"
								onClick={() => act("preview_edit_plan")}
							>
								{t("planPreviewAgain")}
							</Button>
						)}
						<Button
							size="sm"
							variant="ghost"
							onClick={() => act("discard_edit_plan")}
						>
							{t("planDiscard")}
						</Button>
					</>
				)}
				{state === "applied" && (
					<Button
						size="sm"
						variant="secondary"
						onClick={() => act("rollback_edit_plan")}
					>
						{t("planRollback")}
					</Button>
				)}
			</div>
		</li>
	);
}

/** Edit plans of the open project, for review in the header AI popover. */
export function EditPlansSection() {
	const { t } = useI18n();
	const plans = useEditPlanStore((state) => state.plans);
	const [projectId, sceneId] = useEditor((editor) => [
		editor.project.getActiveOrNull()?.metadata.id,
		editor.scenes.getActiveSceneOrNull()?.id,
	]);
	const visible = plans
		.filter((plan) => plan.projectId === projectId && plan.sceneId === sceneId)
		.slice()
		.reverse();
	if (visible.length === 0) return null;
	return (
		<section className="border-b p-3">
			<h3 className="mb-2 text-sm font-medium">{t("editPlans")}</h3>
			<ul className={cn("max-h-80 space-y-2 overflow-y-auto")}>
				{visible.map((plan) => (
					<PlanCard key={plan.id} plan={plan} />
				))}
			</ul>
		</section>
	);
}

/**
 * Draft plans waiting for a decision, shown in the chat panel so the user can
 * apply or discard them right where the AI proposed them.
 */
export function ChatDraftPlans() {
	const { t } = useI18n();
	const plans = useEditPlanStore((state) => state.plans);
	const [projectId, sceneId] = useEditor((editor) => [
		editor.project.getActiveOrNull()?.metadata.id,
		editor.scenes.getActiveSceneOrNull()?.id,
	]);
	const drafts = plans.filter(
		(plan) =>
			plan.projectId === projectId &&
			plan.sceneId === sceneId &&
			plan.status === "draft",
	);
	if (drafts.length === 0) return null;
	return (
		<section className="space-y-1.5" data-testid="chat-draft-plans">
			<h3 className="text-muted-foreground text-xs font-medium">
				{t("chatPendingPlans")}
			</h3>
			<ul className="max-h-64 space-y-2 overflow-y-auto">
				{drafts.map((plan) => (
					<PlanCard key={plan.id} plan={plan} showToolNames={false} />
				))}
			</ul>
		</section>
	);
}

/** Number of draft plans in the open project (for the header badge). */
export function useDraftPlanCount(): number {
	const plans = useEditPlanStore((state) => state.plans);
	const [projectId, sceneId] = useEditor((editor) => [
		editor.project.getActiveOrNull()?.metadata.id,
		editor.scenes.getActiveSceneOrNull()?.id,
	]);
	return plans.filter(
		(plan) =>
			plan.projectId === projectId &&
			plan.sceneId === sceneId &&
			plan.status === "draft",
	).length;
}
