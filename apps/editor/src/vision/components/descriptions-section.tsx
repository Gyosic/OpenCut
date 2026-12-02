"use client";

import { useState } from "react";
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
import {
	analysesForMedia,
	mapDescriptionsToTimeline,
} from "@/project/analyses";
import type { MediaAnalysis } from "@/project/types";
import {
	deleteAnalysis,
	insertDescriptionCaptions,
	type Execute,
} from "@/project/analysis-actions";
import type { VideoElement } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";

const time = (seconds: number) => `${seconds.toFixed(1)}s`;

/** Saved visual descriptions of this clip's video, with review actions (T5.3). */
export function DescriptionsSection({ element }: { element: VideoElement }) {
	const editor = useEditor();
	const { t } = useI18n();
	const analyses = useEditor((current) =>
		analysesForMedia({
			analyses: current.project.getActiveOrNull()?.analyses,
			mediaId: element.mediaId,
		}),
	);
	// OrNull: this panel can render while another project is loading.
	const tracks = useEditor(
		(current) => current.scenes.getActiveSceneOrNull()?.tracks ?? null,
	);
	/** Where a segment shows inside this clip, if anywhere. */
	const placement = (analysis: MediaAnalysis, segmentIndex: number) =>
		tracks
			? mapDescriptionsToTimeline({
					tracks,
					analysis,
					segmentIndexes: [segmentIndex],
				}).find((caption) => caption.clipId === element.id)
			: undefined;
	const [error, setError] = useState<string | null>(null);
	const run = (label: string, body: (execute: Execute) => void) => {
		setError(null);
		try {
			editor.command.execute({
				command: new AgentTransactionCommand({
					label,
					body: (tx) => body((command) => tx.run(command)),
				}),
			});
		} catch {
			setError(t("descriptionsNotVisible"));
		}
	};
	return (
		<Section collapsible sectionKey={`${element.id}:descriptions`}>
			<SectionHeader>
				<SectionTitle>{t("descriptions")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<div className="space-y-3" data-testid="descriptions">
					<p className="text-muted-foreground text-xs">
						{analyses.length > 0
							? t("descriptionsHint")
							: t("descriptionsEmpty")}
					</p>
					{analyses.map((analysis) => (
						<div
							key={analysis.id}
							className="space-y-2 rounded-md border p-2"
							data-testid="description-analysis"
						>
							<p className="text-muted-foreground text-xs">
								{analysis.model} ·{" "}
								{new Date(analysis.createdAt).toLocaleString()}
							</p>
							<ol className="space-y-1">
								{analysis.segments.map((segment, index) => (
									<li key={segment.start}>
										<button
											type="button"
											className="hover:bg-accent w-full rounded px-1 text-left text-xs disabled:opacity-60"
											disabled={!placement(analysis, index)}
											onClick={() => {
												const caption = placement(analysis, index);
												if (caption)
													editor.playback.seek({
														time: mediaTimeFromSeconds({
															seconds: caption.startTime,
														}),
													});
											}}
										>
											<span className="text-muted-foreground tabular-nums">
												{time(segment.start)}–{time(segment.end)}
											</span>{" "}
											{segment.text}{" "}
											<span className="text-muted-foreground">
												({t("descriptionsConfidence")}{" "}
												{Math.round(segment.confidence * 100)}%)
											</span>
										</button>
									</li>
								))}
							</ol>
							<div className="flex flex-wrap gap-2">
								<Button
									size="sm"
									onClick={() =>
										run("Insert description subtitles", (execute) =>
											insertDescriptionCaptions({
												editor,
												analysisId: analysis.id,
												execute,
											}),
										)
									}
								>
									{t("descriptionsInsert")}
								</Button>
								<Button
									size="sm"
									variant="outline"
									onClick={() =>
										run("Delete visual descriptions", (execute) =>
											deleteAnalysis({
												editor,
												analysisId: analysis.id,
												execute,
											}),
										)
									}
								>
									{t("descriptionsDelete")}
								</Button>
							</div>
						</div>
					))}
					{error && (
						<p className="text-destructive text-xs" role="alert">
							{error}
						</p>
					)}
				</div>
			</SectionContent>
		</Section>
	);
}
