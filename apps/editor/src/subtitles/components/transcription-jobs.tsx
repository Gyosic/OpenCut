import { useEffect, useSyncExternalStore } from "react";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { transcriptionJobs } from "@/transcription/jobs";

export function TranscriptionJobsStatus({
	onBusy,
}: {
	onBusy: (busy: boolean) => void;
}) {
	const editor = useEditor();
	const { t } = useI18n();
	const jobs = transcriptionJobs({ editor });
	const snapshot = useSyncExternalStore(
		jobs.subscribe,
		jobs.getSnapshot,
		jobs.getSnapshot,
	);
	const busy = snapshot.some((job) => job.status === "running");
	useEffect(() => {
		onBusy(busy);
	}, [busy, onBusy]);
	if (!snapshot.length) return null;
	return (
		<section
			className="space-y-2 border-t p-3"
			aria-label={t("transcriptionJobs")}
		>
			<h3 className="text-sm font-medium">{t("transcriptionJobs")}</h3>
			{snapshot.slice(-3).map((job) => (
				<div key={job.id} className="space-y-1 rounded border p-2 text-xs">
					<p>{job.mediaName}</p>
					<p role="status">
						{t(
							job.status === "running"
								? "transcriptionRunning"
								: job.status === "complete"
									? "transcriptionComplete"
									: job.status === "cancelled"
										? "transcriptionCancelled"
										: "transcriptionFailed",
						)}
						{job.status === "running" && job.progress.status === "loading-model"
							? ` ${Math.round(job.progress.progress)}%`
							: ""}
					</p>
					{job.error && (
						<p className="text-destructive">
							{job.error.code === "STALE_REVISION"
								? t("sttStale")
								: job.error.message}
						</p>
					)}
					{job.status === "running" && (
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => jobs.cancel({ jobId: job.id })}
						>
							{t("transcriptionCancelJob")}
						</Button>
					)}
				</div>
			))}
		</section>
	);
}
