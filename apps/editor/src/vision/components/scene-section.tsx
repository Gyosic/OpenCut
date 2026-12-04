"use client";

import { useId, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { AgentTransactionCommand } from "@/agent/transaction";
import type { VideoElement } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";
import { sceneJobs } from "../scene-jobs";

export function SceneSection({ element }: { element: VideoElement }) {
	const editor = useEditor();
	const { t } = useI18n();
	const id = useId();
	const jobs = sceneJobs({ editor });
	const snapshot = useSyncExternalStore(
		jobs.subscribe,
		jobs.getSnapshot,
		jobs.getSnapshot,
	);
	const job = [...snapshot].reverse().find((job) => job.clipId === element.id);
	const running = snapshot.some((job) => job.status === "running");
	const [interval, setInterval] = useState("0.5");
	const [threshold, setThreshold] = useState("0.45");
	const [minScene, setMinScene] = useState("0.5");
	const [error, setError] = useState<string | null>(null);
	return (
		<Section collapsible sectionKey={`${element.id}:scenes`}>
			<SectionHeader>
				<SectionTitle>{t("sceneAnalysis")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<div className="space-y-3" data-testid="scene-analysis">
					<p className="text-muted-foreground text-xs">{t("sceneHint")}</p>
					<form
						aria-label={t("sceneSettings")}
						className="space-y-2"
						onSubmit={(event) => {
							event.preventDefault();
							setError(null);
							try {
								jobs.start({
									clipId: element.id,
									interval: Number(interval),
									threshold: Number(threshold),
									minScene: Number(minScene),
								});
							} catch {
								setError(t("sceneFailed"));
							}
						}}
					>
						{[
							{
								name: "interval",
								label: t("sceneInterval"),
								value: interval,
								set: setInterval,
								min: 0.1,
								max: 5,
							},
							{
								name: "threshold",
								label: t("sceneThreshold"),
								value: threshold,
								set: setThreshold,
								min: 0.01,
								max: 1,
							},
							{
								name: "minimum",
								label: t("sceneMinimum"),
								value: minScene,
								set: setMinScene,
								min: 0.1,
								max: 60,
							},
						].map((field) => (
							<label
								key={field.name}
								htmlFor={`${id}-${field.name}`}
								className="block text-xs"
							>
								{field.label}
								<input
									id={`${id}-${field.name}`}
									name={field.name}
									required
									type="number"
									min={field.min}
									max={field.max}
									step="any"
									value={field.value}
									disabled={running}
									onChange={(event) => field.set(event.target.value)}
									className="bg-background mt-1 w-full rounded border p-2 text-sm user-invalid:border-destructive"
								/>
							</label>
						))}
						<Button type="submit" size="sm" disabled={running}>
							{t("sceneDetect")}
						</Button>
						{job?.status === "running" && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => jobs.cancel({ jobId: job.id })}
							>
								{t("sceneCancel")}
							</Button>
						)}
					</form>
					<p
						role="status"
						className="text-xs"
						data-scene-status={job?.status ?? "idle"}
					>
						{job?.status === "running"
							? t("sceneProgress", {
									done: job.progress.done,
									total: job.progress.total,
								})
							: job?.status === "complete"
								? t("sceneFound", {
										count: job.scenes.length,
										interval: job.sampleInterval.toFixed(2),
									})
								: job?.status === "failed"
									? t("sceneFailed")
									: job?.status === "cancelled"
										? t("sceneCancelled")
										: ""}
					</p>
					{error && (
						<p role="alert" className="text-destructive text-xs">
							{error}
						</p>
					)}
					{job?.stale && (
						<p className="text-destructive text-xs">{t("sceneStale")}</p>
					)}
					{job?.status === "complete" && (
						<>
							<label
								htmlFor={`${id}-sharing`}
								className="flex items-start gap-2 text-xs"
							>
								<input
									id={`${id}-sharing`}
									type="checkbox"
									checked={!!job.framesShared}
									disabled={job.stale}
									aria-describedby={`${id}-sharing-hint`}
									onChange={(event) => {
										try {
											jobs.setFrameSharing({
												jobId: job.id,
												allowed: event.target.checked,
											});
											setError(null);
										} catch {
											setError(t("sceneStale"));
										}
									}}
								/>
								{t("sceneShare")}
							</label>
							<p
								id={`${id}-sharing-hint`}
								className="text-muted-foreground text-xs"
							>
								{t("sceneShareHint")}
							</p>
							<ol
								className="max-h-80 space-y-2 overflow-y-auto"
								aria-label={t("sceneList")}
							>
								{job.scenes.map((scene, index) => (
									<li key={scene.start} className="rounded border p-2 text-xs">
										{scene.thumbnail && (
											<Image
												src={scene.thumbnail}
												alt={t("sceneFrame", { number: index + 1 })}
												width={160}
												height={90}
												unoptimized
												className="mb-1 max-w-full object-contain"
											/>
										)}
										<Button
											type="button"
											size="sm"
											variant="text"
											disabled={job.stale}
											onClick={() =>
												editor.playback.seek({
													time: mediaTimeFromSeconds({
														seconds: scene.timelineStart,
													}),
												})
											}
										>
											{t("sceneRange", {
												number: index + 1,
												start: scene.timelineStart.toFixed(2),
												end: scene.timelineEnd.toFixed(2),
											})}
										</Button>
									</li>
								))}
							</ol>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={job.stale || running || job.scenes.length < 2}
								onClick={() => {
									try {
										editor.command.execute({
											command: new AgentTransactionCommand({
												label: "Split at reviewed scenes",
												body: (tx) => {
													jobs.split({
														jobId: job.id,
														execute: (command) => tx.run(command),
													});
												},
											}),
										});
										setError(null);
									} catch {
										setError(t("sceneStale"));
									}
								}}
							>
								{t("sceneSplit")}
							</Button>
						</>
					)}
				</div>
			</SectionContent>
		</Section>
	);
}
