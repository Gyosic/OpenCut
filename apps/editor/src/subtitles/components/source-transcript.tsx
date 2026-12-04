import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type {
	TranscriptionLanguage,
	TranscriptionModelId,
} from "@/transcription/types";
import type { SourceTranscript } from "@/transcription/source";
import { transcriptionJobs } from "@/transcription/jobs";
import { TranscriptEditing } from "./transcript-editing";
import {
	insertSourceCaptions,
	mapSourceTranscript,
} from "@/transcription/source-mapping";

export function SourceTranscriptPanel({
	language,
	modelId,
	disabled,
	onBusy,
	onCaptions,
}: {
	language: TranscriptionLanguage;
	modelId: TranscriptionModelId;
	disabled: boolean;
	onBusy: (busy: boolean) => void;
	onCaptions: (trackId: string) => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets());
	const tracks = useEditor((e) => e.scenes.getActiveScene().tracks);
	const [mediaId, setMediaId] = useState("");
	const asset = assets.find((item) => item.id === mediaId);
	const [result, setResult] = useState<{
		transcript: SourceTranscript;
		cached: boolean;
	} | null>(null);
	const [busy, setBusy] = useState(false);
	const [step, setStep] = useState("");
	const [error, setError] = useState<string | null>(null);
	const controller = useRef<AbortController | null>(null);
	const id = useId();
	useEffect(() => {
		setResult((current) =>
			current?.transcript.mediaId === mediaId &&
			current.transcript.modelId === modelId &&
			current.transcript.language === language
				? current
				: null,
		);
		setError(null);
		return () => controller.current?.abort();
	}, [mediaId, language, modelId]);
	useEffect(
		() => () => {
			controller.current?.abort();
			onBusy(false);
		},
		[onBusy],
	);
	const mapped = useMemo(
		() =>
			asset && result
				? mapSourceTranscript({ tracks, asset, transcript: result.transcript })
				: [],
		[tracks, asset, result],
	);
	const run = async (force: boolean) => {
		if (!asset || controller.current) return;
		const abort = new AbortController();
		controller.current = abort;
		setBusy(true);
		onBusy(true);
		setError(null);
		setStep(t("sttPreparing"));
		try {
			const jobs = transcriptionJobs({ editor });
			const job = jobs.start({
				mediaId: asset.id,
				modelId,
				language,
				force,
				signal: abort.signal,
				onProgress: (progress) =>
					setStep(
						t(
							progress.status === "loading-model"
								? "sttLoading"
								: progress.status === "transcribing"
									? "sttTranscribing"
									: "sttPreparing",
							{ progress: Math.round(progress.progress) },
						),
					),
			});
			const output = await jobs.wait({ jobId: job.id });
			if (!abort.signal.aborted) setResult(output);
		} catch (error) {
			if (!abort.signal.aborted)
				setError(error instanceof Error ? error.message : t("sttFailed"));
		} finally {
			controller.current = null;
			setBusy(false);
			onBusy(false);
		}
	};
	return (
		<details className="border-t p-3">
			<summary className="cursor-pointer text-sm font-medium">
				{t("sourceTranscript")}
			</summary>
			<div className="space-y-3 pt-3">
				<p className="text-muted-foreground text-xs">
					{t("sourceTranscriptHint")}
				</p>
				<label htmlFor={`${id}-media`} className="block text-sm">
					{t("sourceMedia")}
				</label>
				<select
					id={`${id}-media`}
					className="bg-background w-full rounded border p-2 text-sm"
					value={asset?.id ?? ""}
					disabled={busy || disabled}
					onChange={(event) => setMediaId(event.target.value)}
				>
					<option value="">{t("sourceSelect")}</option>
					{assets
						.filter(
							(asset) => asset.type !== "image" && asset.hasAudio !== false,
						)
						.map((asset) => (
							<option key={asset.id} value={asset.id}>
								{asset.name}
							</option>
						))}
				</select>
				<div className="flex flex-wrap gap-2">
					<Button
						type="button"
						size="sm"
						disabled={!asset || busy || disabled}
						onClick={() => void run(false)}
					>
						{t("sourceAnalyze")}
					</Button>
					{result && (
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={busy || disabled}
							onClick={() => void run(true)}
						>
							{t("sourceReanalyze")}
						</Button>
					)}
					{busy && (
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => controller.current?.abort()}
						>
							{t("sttCancel")}
						</Button>
					)}
				</div>
				<p role="status" className="text-xs">
					{busy
						? step
						: result
							? t(result.cached ? "sourceCached" : "sourceStored", {
									count: result.transcript.words.length,
								})
							: ""}
				</p>
				{error && (
					<p role="alert" className="text-destructive text-sm">
						{error}
					</p>
				)}
				{result && (
					<>
						{asset && (
							<TranscriptEditing
								key={`${result.transcript.id}:${result.transcript.createdAt}`}
								asset={asset}
								transcript={result.transcript}
								disabled={busy || disabled}
							/>
						)}
						<p className="text-muted-foreground text-xs">
							{t("sourceMapped", { count: mapped.length })}
						</p>
						<Button
							type="button"
							size="sm"
							disabled={busy || disabled || !mapped.length}
							onClick={() => {
								if (!asset) return;
								try {
									const trackId = insertSourceCaptions({
										editor,
										asset,
										transcript: result.transcript,
									});
									if (trackId) onCaptions(trackId);
								} catch {
									setError(t("sttStale"));
								}
							}}
						>
							{t("sourceGenerate")}
						</Button>
						<ol
							className="max-h-64 space-y-1 overflow-y-auto text-xs"
							aria-label={t("sourceWords")}
						>
							{result.transcript.words.slice(0, 500).map((word) => (
								<li key={`${word.start}:${word.end}`}>
									<span className="text-muted-foreground tabular-nums">
										{word.start.toFixed(2)}–{word.end.toFixed(2)}s
									</span>{" "}
									{word.text}
								</li>
							))}
						</ol>
						{result.transcript.words.length > 500 && (
							<p className="text-xs">{t("sourceTruncated")}</p>
						)}
					</>
				)}
			</div>
		</details>
	);
}
