import { useEffect, useId, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { PlanCard } from "@/agent/plans/edit-plans-section";
import { useEditPlanStore } from "@/agent/plans/store";
import { AgentToolError } from "@/agent/errors";
import {
	analyzeTimelineSilence,
	createSilenceRemovalPlan,
	type SilenceAnalysis,
} from "@/transcription/silence";

export function SilenceEditing() {
	const editor = useEditor();
	const { t } = useI18n();
	const id = useId();
	const controller = useRef<AbortController | null>(null);
	const [busy, setBusy] = useState(false);
	const [thresholdDb, setThresholdDb] = useState("-40");
	const [minSilence, setMinSilence] = useState("0.5");
	const [padding, setPadding] = useState("0.15");
	const [analysis, setAnalysis] = useState<SilenceAnalysis | null>(null);
	const [selected, setSelected] = useState<number[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [planId, setPlanId] = useState<string | null>(null);
	const plan = useEditPlanStore((state) =>
		state.plans.find((plan) => plan.id === planId),
	);
	const failure = (error: unknown) =>
		error instanceof AgentToolError && error.code === "STALE_REVISION"
			? t("silenceStale")
			: t("silenceFailed");
	useEffect(() => () => controller.current?.abort(), []);
	return (
		<details className="border-t p-3">
			<summary className="cursor-pointer text-sm font-medium">
				{t("silenceEditing")}
			</summary>
			<div className="space-y-3 pt-3">
				<p className="text-muted-foreground text-xs">{t("silenceHint")}</p>
				<form
					aria-label={t("silenceSettings")}
					className="space-y-2"
					onSubmit={async (event) => {
						event.preventDefault();
						if (controller.current) return;
						const abort = new AbortController();
						controller.current = abort;
						setBusy(true);
						setError(null);
						setAnalysis(null);
						setSelected([]);
						setPlanId(null);
						try {
							setAnalysis(
								await analyzeTimelineSilence({
									editor,
									signal: abort.signal,
									thresholdDb: Number(thresholdDb),
									minSilence: Number(minSilence),
									padding: Number(padding),
								}),
							);
						} catch (error) {
							if (!abort.signal.aborted) setError(failure(error));
						} finally {
							controller.current = null;
							setBusy(false);
						}
					}}
				>
					{[
						{
							key: "threshold",
							label: t("silenceThreshold"),
							value: thresholdDb,
							set: setThresholdDb,
							min: -96,
							max: -1,
						},
						{
							key: "minimum",
							label: t("silenceMinimum"),
							value: minSilence,
							set: setMinSilence,
							min: 0.02,
							max: 60,
						},
						{
							key: "padding",
							label: t("silencePadding"),
							value: padding,
							set: setPadding,
							min: 0,
							max: 10,
						},
					].map((field) => (
						<label
							key={field.key}
							className="block text-xs"
							htmlFor={`${id}-${field.key}`}
						>
							{field.label}
							<input
								id={`${id}-${field.key}`}
								name={field.key}
								type="number"
								required
								min={field.min}
								max={field.max}
								step="any"
								disabled={busy}
								className="bg-background mt-1 w-full rounded border p-2 user-invalid:border-destructive"
								value={field.value}
								onChange={(event) => {
									field.set(event.target.value);
									setAnalysis(null);
									setSelected([]);
									setPlanId(null);
									setError(null);
								}}
							/>
						</label>
					))}
					<Button type="submit" size="sm" disabled={busy}>
						{t("silenceAnalyze")}
					</Button>
					{busy && (
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => controller.current?.abort()}
						>
							{t("silenceCancel")}
						</Button>
					)}
				</form>
				<p role="status" className="text-xs">
					{busy
						? t("silenceAnalyzing")
						: analysis
							? t("silenceFound", { count: analysis.ranges.length })
							: ""}
				</p>
				{analysis && (
					<>
						<fieldset className="max-h-64 space-y-1 overflow-y-auto">
							<legend className="text-xs">{t("silenceChooseRanges")}</legend>
							{analysis.ranges.slice(0, 500).map((range, index) => (
								<div
									key={`${range.start}:${range.end}`}
									className="flex items-center gap-2"
								>
									<input
										id={`${id}-range-${index}`}
										type="checkbox"
										checked={selected.includes(index)}
										onChange={(event) =>
											setSelected((current) =>
												event.target.checked
													? [...current, index]
													: current.filter((item) => item !== index),
											)
										}
									/>
									<label htmlFor={`${id}-range-${index}`} className="text-xs">
										{range.start.toFixed(2)}–{range.end.toFixed(2)}s
									</label>
								</div>
							))}
						</fieldset>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={!selected.length || busy}
							onClick={() => {
								try {
									setPlanId(
										createSilenceRemovalPlan({
											editor,
											analysis,
											selected,
											title: t("silencePlanTitle"),
											rationale: t("silenceHint"),
										}),
									);
									setError(null);
								} catch (error) {
									setError(failure(error));
								}
							}}
						>
							{t("silencePreview")}
						</Button>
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
