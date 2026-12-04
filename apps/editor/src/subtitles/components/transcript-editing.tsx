import { useId, useMemo, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { useEditPlanStore } from "@/agent/plans/store";
import { PlanCard } from "@/agent/plans/edit-plans-section";
import type { MediaAsset } from "@/media/types";
import type { TimelineElement } from "@/timeline";
import type { SourceTranscript } from "@/transcription/source";
import { mapSourceTranscript } from "@/transcription/source-mapping";
import { createTranscriptDeletionPlan } from "@/transcription/editing";

export function TranscriptEditing({
	asset,
	transcript,
	disabled,
}: {
	asset: MediaAsset;
	transcript: SourceTranscript;
	disabled: boolean;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const tracks = useEditor((e) => e.scenes.getActiveScene().tracks);
	const mapped = useMemo(
		() => mapSourceTranscript({ tracks, asset, transcript }),
		[tracks, asset, transcript],
	);
	const [elementId, setElementId] = useState("");
	const [selected, setSelected] = useState<number[]>([]);
	const [planId, setPlanId] = useState<string | null>(null);
	const plan = useEditPlanStore((state) =>
		state.plans.find((plan) => plan.id === planId),
	);
	const [error, setError] = useState<string | null>(null);
	const id = useId();
	const clips = [...new Set(mapped.map((word) => word.elementId))];
	const words = mapped.filter((word) => word.elementId === elementId);
	const clipName = (clipId: string) =>
		[tracks.main, ...tracks.overlay, ...tracks.audio]
			.flatMap<TimelineElement>((track) => track.elements)
			.find((element) => element.id === clipId)?.name ?? clipId;
	return (
		<section
			className="space-y-2 border-t pt-3"
			aria-label={t("transcriptEditing")}
		>
			<h4 className="text-sm font-medium">{t("transcriptEditing")}</h4>
			<p className="text-muted-foreground text-xs">
				{t("transcriptDeleteHint")}
			</p>
			<label htmlFor={`${id}-clip`} className="block text-xs">
				{t("transcriptClip")}
			</label>
			<select
				id={`${id}-clip`}
				className="bg-background w-full rounded border p-2 text-sm"
				value={clips.includes(elementId) ? elementId : ""}
				disabled={disabled}
				onChange={(event) => {
					setElementId(event.target.value);
					setSelected([]);
					setError(null);
				}}
			>
				<option value="">{t("transcriptChooseClip")}</option>
				{clips.map((clipId) => (
					<option key={clipId} value={clipId}>
						{clipName(clipId)} ·{" "}
						{mapped.find((word) => word.elementId === clipId)?.start.toFixed(2)}
						s
					</option>
				))}
			</select>
			<fieldset
				disabled={disabled}
				className="max-h-64 space-y-1 overflow-y-auto"
			>
				<legend className="text-xs">{t("transcriptChooseWords")}</legend>
				{words.slice(0, 500).map((word) => (
					<div key={word.wordIndex} className="flex items-start gap-2">
						<input
							type="checkbox"
							id={`${id}-${word.wordIndex}`}
							checked={selected.includes(word.wordIndex)}
							onChange={(event) => {
								setSelected((current) =>
									event.target.checked
										? [...current, word.wordIndex]
										: current.filter((index) => index !== word.wordIndex),
								);
								setError(null);
							}}
						/>
						<label htmlFor={`${id}-${word.wordIndex}`} className="text-xs">
							{word.text}{" "}
							<span className="text-muted-foreground">
								{word.start.toFixed(2)}–{word.end.toFixed(2)}s
							</span>
						</label>
					</div>
				))}
			</fieldset>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={disabled || !selected.length || !words.length}
				onClick={() => {
					try {
						setPlanId(
							createTranscriptDeletionPlan({
								editor,
								asset,
								transcript,
								elementId,
								wordIndexes: selected,
								title: t("transcriptDeleteTitle"),
								rationale: t("transcriptDeleteHint"),
							}),
						);
						setError(null);
					} catch (error) {
						setError(
							error instanceof Error
								? error.message
								: t("transcriptDeleteFailed"),
						);
					}
				}}
			>
				{t("transcriptPreviewDelete")}
			</Button>
			{error && (
				<p role="alert" className="text-destructive text-xs">
					{error}
				</p>
			)}
			{plan && (
				<>
					<p className="text-muted-foreground text-xs">
						{t("transcriptPlanHint")}
					</p>
					<ul>
						<PlanCard
							plan={plan}
							allowRepreview={false}
							showToolNames={false}
						/>
					</ul>
				</>
			)}
		</section>
	);
}
