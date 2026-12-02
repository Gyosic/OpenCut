"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { createDefaultAgentToolRegistry } from "@/agent";
import { Button } from "@/components/ui/button";
import { suggestionJobs } from "@/editing/suggestion-jobs";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { shortJobs } from "../short-jobs";

/** Vertical short as a copy of this project (T5.6, D-041). */
export function ShortsSection() {
	const editor = useEditor();
	const { t } = useI18n();
	const id = useId();
	const suggestions = suggestionJobs({ editor });
	const snapshot = useSyncExternalStore(
		suggestions.subscribe,
		suggestions.getSnapshot,
		suggestions.getSnapshot,
	);
	const latest = snapshot.at(-1);
	const highlights =
		latest?.status === "complete" && !latest.stale
			? latest.suggestions.filter((item) => item.action === "keep")
			: [];
	const [fit, setFit] = useState<"contain" | "cover">("contain");
	const [useHighlights, setUseHighlights] = useState(false);
	const [busy, setBusy] = useState(false);
	return (
		<details className="border-t p-3" data-testid="shorts">
			<summary className="cursor-pointer text-sm font-medium">
				{t("shorts")}
			</summary>
			<form
				className="space-y-2 pt-3"
				onSubmit={(event) => {
					event.preventDefault();
					const result = createDefaultAgentToolRegistry().execute({
						editor,
						call: {
							name: "create_short",
							input: {
								fit,
								background: fit === "contain" ? "blur" : "keep",
								...(useHighlights && highlights.length
									? {
											keepRanges: highlights.map(({ start, end }) => ({
												start,
												end,
											})),
										}
									: {}),
							},
						},
					});
					if (!result.ok) {
						toast.error(t("shortsFailed"), {
							description: result.error.message,
						});
						return;
					}
					setBusy(true);
					const jobs = shortJobs({ editor });
					void jobs
						.wait({ jobId: (result.output as { id: string }).id })
						.then((job) => {
							if (job.status === "complete") toast.success(t("shortsDone"));
							else
								toast.error(t("shortsFailed"), {
									description: job.error?.message,
								});
						})
						.finally(() => setBusy(false));
				}}
			>
				<p className="text-muted-foreground text-xs">{t("shortsHint")}</p>
				<label className="block text-xs" htmlFor={`${id}-fit`}>
					{t("shortsFit")}
					<select
						id={`${id}-fit`}
						className="bg-background mt-1 w-full rounded border p-2"
						value={fit}
						onChange={(event) =>
							setFit(event.target.value as "contain" | "cover")
						}
					>
						<option value="contain">{t("shortsFitContain")}</option>
						<option value="cover">{t("shortsFitCover")}</option>
					</select>
				</label>
				<label className="flex items-center gap-2 text-xs">
					<input
						type="checkbox"
						disabled={highlights.length === 0}
						checked={useHighlights && highlights.length > 0}
						onChange={(event) => setUseHighlights(event.target.checked)}
					/>
					{t("shortsUseHighlights")}
					{highlights.length > 0 ? ` (${highlights.length})` : ""}
				</label>
				{highlights.length === 0 && (
					<p className="text-muted-foreground text-xs">
						{t("shortsNoHighlights")}
					</p>
				)}
				<Button type="submit" size="sm" disabled={busy}>
					{busy ? t("shortsWorking") : t("shortsCreate")}
				</Button>
			</form>
		</details>
	);
}
