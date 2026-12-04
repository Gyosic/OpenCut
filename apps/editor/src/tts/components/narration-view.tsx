"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { fetchTtsStatus } from "../client";
import { narrationJobs } from "../narration-jobs";
import {
	MAX_TTS_TEXT,
	type TtsProviderId,
	type TtsStatusResponse,
} from "../types";

/** T4.7: text → speech → audio clip at the playhead. */
export function NarrationView() {
	const { t } = useI18n();
	const editor = useEditor();
	const jobs = narrationJobs({ editor });
	const snapshot = useSyncExternalStore(
		jobs.subscribe,
		jobs.getSnapshot,
		jobs.getSnapshot,
	);
	const [status, setStatus] = useState<TtsStatusResponse | null>(null);
	const [text, setText] = useState("");
	const [provider, setProvider] = useState<TtsProviderId | "">("");
	const [voice, setVoice] = useState("");
	const [startError, setStartError] = useState<string | null>(null);
	const [jobId, setJobId] = useState<string | null>(null);

	useEffect(() => {
		let alive = true;
		fetchTtsStatus()
			.then((next) => {
				if (!alive) return;
				setStatus(next);
				setProvider(next.defaultProvider ?? "");
			})
			.catch(
				() => alive && setStatus({ providers: [], defaultProvider: null }),
			);
		return () => {
			alive = false;
		};
	}, []);

	const job = snapshot.find((candidate) => candidate.id === jobId);
	const running = job?.status === "running";
	const selected = status?.providers.find(
		(candidate) => candidate.id === provider,
	);
	const generate = () => {
		setStartError(null);
		try {
			const started = jobs.start({
				text,
				start: editor.playback.getCurrentTime(),
				provider: provider || undefined,
				voice: voice.trim() || undefined,
			});
			setJobId(started.id);
		} catch (error) {
			setStartError(error instanceof Error ? error.message : String(error));
		}
	};

	if (status && status.providers.length === 0)
		return (
			<p
				className="text-muted-foreground text-xs"
				data-testid="narration-status"
				data-narration-status="unavailable"
			>
				{t("narrationNoProvider")}
			</p>
		);

	const state = startError ? "failed" : (job?.status ?? "idle");
	return (
		<div className="flex flex-col gap-3">
			<textarea
				aria-label={t("narrationText")}
				placeholder={t("narrationText")}
				className="bg-background min-h-28 rounded-md border p-2 text-sm"
				maxLength={MAX_TTS_TEXT}
				value={text}
				disabled={running}
				onChange={(event) => setText(event.target.value)}
			/>
			<div className="flex flex-col gap-2">
				<select
					aria-label={t("narrationProvider")}
					className="bg-background h-8 w-full rounded-md border px-1 text-xs"
					value={provider}
					disabled={running || !status}
					onChange={(event) => setProvider(event.target.value as TtsProviderId)}
				>
					{status?.providers.map((candidate) => (
						<option key={candidate.id} value={candidate.id}>
							{candidate.engine} (
							{candidate.local ? t("narrationLocal") : t("narrationPaid")})
						</option>
					))}
				</select>
				<Input
					aria-label={t("narrationVoice")}
					placeholder={t("narrationVoice")}
					className="h-8 text-xs"
					list="narration-voices"
					value={voice}
					disabled={running}
					onChange={(event) => setVoice(event.target.value)}
				/>
				<datalist id="narration-voices">
					{selected?.voices.map((name) => (
						<option key={name} value={name} />
					))}
				</datalist>
			</div>
			<Button
				size="sm"
				variant="secondary"
				disabled={running || !status || !text.trim()}
				onClick={generate}
			>
				{t("narrationGenerate")}
			</Button>
			<p
				className="text-muted-foreground text-xs"
				data-testid="narration-status"
				data-narration-status={state}
			>
				{startError
					? t("narrationFailed", { message: startError })
					: job?.status === "running"
						? t("narrationRunning")
						: job?.status === "complete" && job.clip
							? t("narrationDone", {
									seconds: (job.clip.end - job.clip.start).toFixed(1),
									start: job.clip.start.toFixed(1),
								})
							: job?.status === "failed"
								? t("narrationFailed", { message: job.error?.message ?? "" })
								: t("narrationHint")}
			</p>
		</div>
	);
}
