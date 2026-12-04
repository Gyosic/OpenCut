"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionField } from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/i18n/provider";
import { DEFAULT_LOUDNESS_TARGET, LOUDNESS_TARGETS } from "@/media/loudness";
import { type DuckingJob, duckingJobs } from "@/media/ducking-jobs";
import { type LoudnessJob, loudnessJobs } from "@/media/loudness-jobs";
import type { AudioElement, VideoElement } from "@/timeline";
import { type MediaTime, mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";

const TARGET_TEXT: Record<(typeof LOUDNESS_TARGETS)[number], MessageKey> = {
	[-14]: "loudnessTargetOnline",
	[-16]: "loudnessTargetSpeech",
	[-23]: "loudnessTargetBroadcast",
};

const ERROR_TEXT: Record<string, MessageKey> = {
	STALE_REVISION: "loudnessStale",
	OUT_OF_RANGE: "loudnessNoSound",
	UNSUPPORTED: "loudnessUnsupported",
	CONFLICT: "loudnessBusy",
	CANCELLED: "loudnessCancelled",
};

function formatDb(value: number) {
	return `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
}

/** Fade length in seconds; committed on blur/Enter as one undo step. */
function FadeField({
	label,
	field,
	element,
	trackId,
}: {
	label: string;
	field: "fadeIn" | "fadeOut";
	element: AudioElement | VideoElement;
	trackId: string;
}) {
	const editor = useEditor();
	const current = (element[field] ?? 0) / TICKS_PER_SECOND;
	const [draft, setDraft] = useState(String(current));
	useEffect(() => setDraft(String(Math.round(current * 100) / 100)), [current]);

	const commit = () => {
		const parsed = Number.parseFloat(draft);
		const duration = element.duration / TICKS_PER_SECOND;
		const other =
			(element[field === "fadeIn" ? "fadeOut" : "fadeIn"] ?? 0) /
			TICKS_PER_SECOND;
		if (!Number.isFinite(parsed) || parsed < 0) {
			setDraft(String(current));
			return;
		}
		const seconds = Math.min(parsed, Math.max(0, duration - other));
		const next: MediaTime | undefined =
			seconds > 0 ? mediaTimeFromSeconds({ seconds }) : undefined;
		if ((next ?? 0) === (element[field] ?? 0)) {
			setDraft(String(Math.round(current * 100) / 100));
			return;
		}
		editor.timeline.updateElements({
			updates: [{ trackId, elementId: element.id, patch: { [field]: next } }],
		});
	};

	return (
		<SectionField label={label}>
			<div className="flex items-center gap-2">
				<Input
					type="number"
					min={0}
					step={0.1}
					value={draft}
					aria-label={label}
					onChange={(event) => setDraft(event.target.value)}
					onBlur={commit}
					onKeyDown={(event) => {
						if (event.key === "Enter") commit();
					}}
				/>
				<span className="text-muted-foreground text-xs">s</span>
			</div>
		</SectionField>
	);
}

/** Fades and loudness normalization for one audio-capable clip (T3.7). */
export function AudioDynamics({
	element,
	trackId,
}: {
	element: AudioElement | VideoElement;
	trackId: string;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const jobs = loudnessJobs({ editor });
	const snapshot = useSyncExternalStore(
		jobs.subscribe,
		jobs.getSnapshot,
		jobs.getSnapshot,
	);
	const [target, setTarget] = useState<number>(DEFAULT_LOUDNESS_TARGET);
	const [startError, setStartError] = useState<string | null>(null);
	const job: LoudnessJob | undefined = [...snapshot]
		.reverse()
		.find((candidate) =>
			candidate.clips.some((clip) => clip.clipId === element.id),
		);
	const result = job?.clips.find((clip) => clip.clipId === element.id);
	const running = snapshot.some((candidate) => candidate.status === "running");
	const canNormalize =
		element.type === "video" || element.sourceType === "upload";

	const start = () => {
		setStartError(null);
		try {
			jobs.start({ clipIds: [element.id], targetLufs: target });
		} catch (error) {
			const code = (error as { code?: string }).code ?? "";
			setStartError(code);
		}
	};
	const errorCode =
		startError ?? (job?.status !== "complete" ? job?.error?.code : null);

	return (
		<>
			<FadeField
				label={t("fadeIn")}
				field="fadeIn"
				element={element}
				trackId={trackId}
			/>
			<FadeField
				label={t("fadeOut")}
				field="fadeOut"
				element={element}
				trackId={trackId}
			/>
			{canNormalize && (
				<SectionField label={t("normalizeLoudness")}>
					<div className="space-y-2" data-testid="loudness-normalize">
						<div className="flex items-center gap-2">
							<select
								aria-label={t("loudnessTarget")}
								className="bg-background h-8 min-w-0 flex-1 rounded-md border px-1 text-xs"
								value={target}
								disabled={running}
								onChange={(event) => setTarget(Number(event.target.value))}
							>
								{LOUDNESS_TARGETS.map((value) => (
									<option key={value} value={value}>
										{t(TARGET_TEXT[value])}
									</option>
								))}
							</select>
							{running && job?.status === "running" ? (
								<Button
									size="sm"
									variant="secondary"
									onClick={() => jobs.cancel({ jobId: job.id })}
								>
									{t("loudnessCancel")}
								</Button>
							) : (
								<Button
									size="sm"
									variant="secondary"
									disabled={running}
									onClick={start}
								>
									{t("loudnessApply")}
								</Button>
							)}
						</div>
						<p
							className="text-muted-foreground text-xs"
							data-testid="loudness-status"
							data-loudness-status={
								startError ? "failed" : (job?.status ?? "idle")
							}
						>
							{job?.status === "running" && !startError
								? t("loudnessMeasuring")
								: errorCode
									? t(ERROR_TEXT[errorCode] ?? "loudnessFailed")
									: job?.status === "complete" && result
										? result.skipped
											? t("loudnessNoSound")
											: t("loudnessResult", {
													lufs: formatDb(result.measuredLufs ?? 0),
													before: formatDb(result.volumeBefore),
													after: formatDb(result.volumeAfter ?? 0),
												}) +
												(result.limitedBy === "peak"
													? ` ${t("loudnessPeakLimited")}`
													: result.limitedBy === "range"
														? ` ${t("loudnessRangeLimited")}`
														: "")
										: t("loudnessHint")}
						</p>
					</div>
				</SectionField>
			)}
			<DuckingField element={element} />
		</>
	);
}

const DUCK_AMOUNTS = [-6, -9, -12, -18, -24] as const;
const DUCK_ERROR_TEXT: Record<string, MessageKey> = {
	CONFLICT: "duckHasKeyframes",
	OUT_OF_RANGE: "duckNoSpeech",
	STALE_REVISION: "loudnessStale",
};

/** T4.5: lower this music clip under speech from the other clips. */
export function DuckingField({
	element,
}: {
	element: AudioElement | VideoElement;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const jobs = duckingJobs({ editor });
	const snapshot = useSyncExternalStore(
		jobs.subscribe,
		jobs.getSnapshot,
		jobs.getSnapshot,
	);
	const [duckDb, setDuckDb] = useState<number>(-12);
	const [replace, setReplace] = useState(false);
	const [startError, setStartError] = useState<string | null>(null);
	const job: DuckingJob | undefined = [...snapshot]
		.reverse()
		.find((candidate) =>
			candidate.clips.some((clip) => clip.clipId === element.id),
		);
	const result = job?.clips.find((clip) => clip.clipId === element.id);
	const running = snapshot.some((candidate) => candidate.status === "running");
	const start = () => {
		setStartError(null);
		try {
			jobs.start({
				clipIds: [element.id],
				duckDb,
				replaceKeyframes: replace,
			});
		} catch (error) {
			setStartError((error as { code?: string }).code ?? "INTERNAL");
		}
	};
	const errorCode =
		startError ?? (job?.status === "failed" ? job.error?.code : null);
	const status = startError ? "failed" : (job?.status ?? "idle");
	return (
		<SectionField label={t("duckMusic")}>
			<div className="space-y-2" data-testid="ducking">
				<div className="flex items-center gap-2">
					<select
						aria-label={t("duckAmount")}
						className="bg-background h-8 min-w-0 flex-1 rounded-md border px-1 text-xs"
						value={duckDb}
						disabled={running}
						onChange={(event) => setDuckDb(Number(event.target.value))}
					>
						{DUCK_AMOUNTS.map((value) => (
							<option key={value} value={value}>
								{value} dB
							</option>
						))}
					</select>
					{running && job?.status === "running" ? (
						<Button
							size="sm"
							variant="secondary"
							onClick={() => jobs.cancel({ jobId: job.id })}
						>
							{t("loudnessCancel")}
						</Button>
					) : (
						<Button
							size="sm"
							variant="secondary"
							disabled={running}
							onClick={start}
						>
							{t("duckApply")}
						</Button>
					)}
				</div>
				<label className="flex items-center gap-2 text-xs">
					<input
						type="checkbox"
						checked={replace}
						disabled={running}
						onChange={(event) => setReplace(event.target.checked)}
					/>
					{t("duckReplace")}
				</label>
				<p
					className="text-muted-foreground text-xs"
					data-testid="ducking-status"
					data-ducking-status={status}
				>
					{job?.status === "running" && !startError
						? t("duckRunning")
						: errorCode
							? t(DUCK_ERROR_TEXT[errorCode] ?? "duckFailed")
							: job?.status === "complete" && result
								? result.keyframes > 0
									? t("duckResult", {
											db: String(job.settings.duckDb),
											seconds: String(result.duckedSeconds),
											keys: String(result.keyframes),
										})
									: t("duckNoOverlap")
								: t("duckHint")}
				</p>
			</div>
		</SectionField>
	);
}
