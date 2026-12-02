"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { createDefaultAgentToolRegistry } from "@/agent";
import { AgentToolError } from "@/agent/errors";
import { PlanCard } from "@/agent/plans/edit-plans-section";
import { useEditPlanStore } from "@/agent/plans/store";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { suggestionJobs } from "../suggestion-jobs";

/** Local edit suggestions → reviewed edit plan (T5.4, D-039). */
export function EditSuggestions() {
	const editor = useEditor();
	const { t } = useI18n();
	const id = useId();
	const jobs = suggestionJobs({ editor });
	const snapshot = useSyncExternalStore(
		jobs.subscribe,
		jobs.getSnapshot,
		jobs.getSnapshot,
	);
	const job = snapshot.at(-1);
	const [silence, setSilence] = useState(true);
	const [speech, setSpeech] = useState(true);
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [planId, setPlanId] = useState<string | null>(null);
	const plan = useEditPlanStore((state) =>
		state.plans.find((item) => item.id === planId),
	);
	const failure = (cause: unknown) =>
		cause instanceof AgentToolError && cause.code === "STALE_REVISION"
			? t("suggestionsStale")
			: cause instanceof AgentToolError
				? cause.message
				: t("suggestionsFailed");
	const makePlan = (mode: "remove" | "keep") => {
		if (!job) return;
		const ids = job.suggestions
			.filter((item) => selected.includes(item.id))
			.filter((item) => item.action === (mode === "keep" ? "keep" : "remove"))
			.map((item) => item.id);
		try {
			const registry = createDefaultAgentToolRegistry();
			const result = registry.execute({
				editor,
				call: {
					name: "plan_edit_suggestions",
					input: { jobId: job.id, mode, suggestionIds: ids },
				},
			});
			if (!result.ok) throw new AgentToolError(result.error);
			setPlanId((result.output as { planId: string }).planId);
			setError(null);
		} catch (cause) {
			setError(failure(cause));
		}
	};
	const running = job?.status === "running";
	const chosen =
		job?.suggestions.filter((item) => selected.includes(item.id)) ?? [];
	return (
		<details className="border-t p-3" data-testid="edit-suggestions">
			<summary className="cursor-pointer text-sm font-medium">
				{t("suggestions")}
			</summary>
			<div className="space-y-3 pt-3">
				<p className="text-muted-foreground text-xs">{t("suggestionsHint")}</p>
				<form
					className="space-y-2"
					onSubmit={(event) => {
						event.preventDefault();
						setError(null);
						setSelected([]);
						setPlanId(null);
						try {
							const started = jobs.start({
								silence,
								speech,
								highlightQuery: query.trim() || undefined,
							});
							void jobs
								.wait({ jobId: started.id })
								.then((done) =>
									setSelected(
										done.suggestions
											.filter(
												(item) => item.action === "remove" || query.trim(),
											)
											.map((item) => item.id),
									),
								);
						} catch (cause) {
							setError(failure(cause));
						}
					}}
				>
					<label className="flex items-center gap-2 text-xs">
						<input
							type="checkbox"
							checked={silence}
							onChange={(event) => setSilence(event.target.checked)}
						/>
						{t("suggestionsSilence")}
					</label>
					<label className="flex items-center gap-2 text-xs">
						<input
							type="checkbox"
							checked={speech}
							onChange={(event) => setSpeech(event.target.checked)}
						/>
						{t("suggestionsSpeech")}
					</label>
					<label className="block text-xs" htmlFor={`${id}-query`}>
						{t("suggestionsQuery")}
						<input
							id={`${id}-query`}
							className="bg-background mt-1 w-full rounded border p-2"
							value={query}
							maxLength={200}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</label>
					<div className="flex flex-wrap gap-2">
						<Button type="submit" size="sm" disabled={running}>
							{t("suggestionsFind")}
						</Button>
						{running && job && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => jobs.cancel({ jobId: job.id })}
							>
								{t("suggestionsCancel")}
							</Button>
						)}
					</div>
				</form>
				<p
					role="status"
					className="text-xs"
					data-testid="suggestions-status"
					data-status={job?.status ?? ""}
				>
					{running
						? t("suggestionsRunning")
						: job?.status === "complete"
							? job.stale
								? t("suggestionsStale")
								: job.suggestions.length
									? t("suggestionsFound", { count: job.suggestions.length })
									: t("suggestionsNone")
							: job?.error
								? job.error.code === "STALE_REVISION"
									? t("suggestionsStale")
									: t("suggestionsFailed")
								: ""}
				</p>
				{job?.status === "complete" &&
					!job.stale &&
					job.suggestions.length > 0 && (
						<>
							<fieldset className="max-h-72 space-y-1 overflow-y-auto">
								{job.suggestions.map((item) => (
									<div key={item.id} className="flex items-start gap-2">
										<input
											id={`${id}-${item.id}`}
											type="checkbox"
											className="mt-0.5"
											checked={selected.includes(item.id)}
											onChange={(event) =>
												setSelected((current) =>
													event.target.checked
														? [...current, item.id]
														: current.filter((value) => value !== item.id),
												)
											}
										/>
										<label htmlFor={`${id}-${item.id}`} className="text-xs">
											<span className="font-medium">
												{t(`suggestionKind_${item.kind}`)}
											</span>{" "}
											<span className="text-muted-foreground tabular-nums">
												{item.start.toFixed(2)}–{item.end.toFixed(2)}s
											</span>{" "}
											{item.reason}
										</label>
									</div>
								))}
							</fieldset>
							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={!chosen.some((item) => item.action === "remove")}
									onClick={() => makePlan("remove")}
								>
									{t("suggestionsRemove")}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={!chosen.some((item) => item.action === "keep")}
									onClick={() => makePlan("keep")}
								>
									{t("suggestionsKeep")}
								</Button>
							</div>
						</>
					)}
				{error && (
					<p role="alert" className="text-destructive text-xs">
						{error}
					</p>
				)}
				{plan && (
					<ul>
						<PlanCard
							plan={plan}
							allowRepreview={false}
							showToolNames={false}
						/>
					</ul>
				)}
			</div>
		</details>
	);
}
