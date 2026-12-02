"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
	Section,
	SectionContent,
	SectionField,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/i18n/provider";
import type { ImageElement, VideoElement } from "@/timeline";
import { type TrackingJob, trackingJobs } from "../tracking-jobs";

const TARGETS = {
	face: { kind: "face", labels: undefined, text: "trackFaces" },
	person: { kind: "object", labels: ["person"], text: "trackPeople" },
	car: {
		kind: "object",
		labels: ["car", "truck", "bus", "motorcycle"],
		text: "trackVehicles",
	},
} as const satisfies Record<
	string,
	{ kind: "face" | "object"; labels: string[] | undefined; text: MessageKey }
>;
type Target = keyof typeof TARGETS;

/** T4.8: find faces/people/vehicles in this clip and blur them as they move. */
export function TrackingSection({
	element,
}: {
	element: VideoElement | ImageElement;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const jobs = trackingJobs({ editor });
	const snapshot = useSyncExternalStore(
		jobs.subscribe,
		jobs.getSnapshot,
		jobs.getSnapshot,
	);
	const [target, setTarget] = useState<Target>("face");
	const [startError, setStartError] = useState<string | null>(null);
	const job: TrackingJob | undefined = [...snapshot]
		.reverse()
		.find((candidate) => candidate.clipId === element.id);
	const running = snapshot.some((candidate) => candidate.status === "running");
	const start = () => {
		setStartError(null);
		const { kind, labels } = TARGETS[target];
		try {
			jobs.start({
				clipId: element.id,
				kind,
				labels: labels ? [...labels] : undefined,
				apply: "mosaic",
			});
		} catch (error) {
			setStartError(error instanceof Error ? error.message : String(error));
		}
	};
	const status = startError ? "failed" : (job?.status ?? "idle");
	return (
		<Section collapsible sectionKey={`${element.id}:tracking`}>
			<SectionHeader>
				<SectionTitle>{t("trackingBlur")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<div className="space-y-2" data-testid="tracking">
					<SectionField label={t("trackingTarget")}>
						<div className="flex items-center gap-2">
							<select
								aria-label={t("trackingTarget")}
								className="bg-background h-8 min-w-0 flex-1 rounded-md border px-1 text-xs"
								value={target}
								disabled={running}
								onChange={(event) => setTarget(event.target.value as Target)}
							>
								{(Object.keys(TARGETS) as Target[]).map((key) => (
									<option key={key} value={key}>
										{t(TARGETS[key].text)}
									</option>
								))}
							</select>
							{job?.status === "running" ? (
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
									{t("trackingApply")}
								</Button>
							)}
						</div>
					</SectionField>
					<p
						className="text-muted-foreground text-xs"
						data-testid="tracking-status"
						data-tracking-status={status}
					>
						{startError
							? t("trackingFailed", { message: startError })
							: job?.status === "running"
								? t("trackingRunning", {
										done: String(job.progress.done),
										total: String(job.progress.total),
									})
								: job?.status === "complete"
									? job.tracks.length > 0
										? t("trackingDone", { count: String(job.tracks.length) })
										: t("trackingNone")
									: job?.status === "failed"
										? t("trackingFailed", { message: job.error?.message ?? "" })
										: t("trackingHint")}
					</p>
				</div>
			</SectionContent>
		</Section>
	);
}
