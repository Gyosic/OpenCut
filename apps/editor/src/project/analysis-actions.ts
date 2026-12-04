import { AgentToolError } from "@/agent/errors";
import type { Command } from "@/commands/base-command";
import { SetProjectAnalysesCommand } from "@/commands/project/set-project-analyses";
import type { EditorCore } from "@/core";
import type { MediaAnalysis, VisualDescriptionSegment } from "@/project/types";
import type { TimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { sceneJobs } from "@/vision/scene-jobs";
import {
	ANALYSIS_LIMITS,
	type DescriptionCaption,
	mapDescriptionsToTimeline,
	segmentProblem,
} from "./analyses";
import { captionTrackCommands } from "@/subtitles/insert";

/** Runs one command as part of the caller's undo step (tx.run for agents). */
export type Execute = (command: Command) => void;

function analyses({ editor }: { editor: EditorCore }): MediaAnalysis[] {
	return editor.project.getActive()?.analyses ?? [];
}

export function requireAnalysis({
	editor,
	analysisId,
}: {
	editor: EditorCore;
	analysisId: string;
}): MediaAnalysis {
	const analysis = analyses({ editor }).find((item) => item.id === analysisId);
	if (!analysis)
		throw new AgentToolError({
			code: "NOT_FOUND",
			message: `Analysis "${analysisId}" not found in this project`,
		});
	return analysis;
}

/**
 * Save structured visual descriptions of a media file (T5.3, D-038).
 * Validated against the source; replaces `replaceAnalysisId` when given.
 */
export function saveVisualDescriptions({
	editor,
	mediaId,
	model,
	segments,
	origin = "ai",
	sceneJobId,
	language,
	replaceAnalysisId,
	execute,
}: {
	editor: EditorCore;
	mediaId: string;
	model: string;
	segments: VisualDescriptionSegment[];
	origin?: MediaAnalysis["origin"];
	sceneJobId?: string;
	language?: string;
	replaceAnalysisId?: string;
	execute: Execute;
}): MediaAnalysis {
	const asset = editor.media.getAssets().find((item) => item.id === mediaId);
	if (!asset || asset.type !== "video")
		throw new AgentToolError({
			code: asset ? "UNSUPPORTED" : "NOT_FOUND",
			message: asset
				? `Media "${asset.name}" is ${asset.type}; descriptions are for video`
				: `Media "${mediaId}" not found in this project`,
		});
	if (segments.length === 0 || segments.length > ANALYSIS_LIMITS.segments)
		throw new AgentToolError({
			code: "INVALID_INPUT",
			message: `Give 1–${ANALYSIS_LIMITS.segments} segments`,
		});
	const problem = segmentProblem({ segments, mediaDuration: asset.duration });
	if (problem)
		throw new AgentToolError({ code: "OUT_OF_RANGE", message: problem });
	if (sceneJobId) {
		const job = sceneJobs({ editor }).get({ jobId: sceneJobId });
		if (job.status !== "complete" || job.stale)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message:
					"That scene analysis is not current (clip or source changed); describe a fresh analysis",
			});
		const { tracks } = editor.scenes.getActiveScene();
		const clipMedia = [tracks.main, ...tracks.overlay]
			.flatMap<TimelineElement>((track) => track.elements)
			.find((element) => element.id === job.clipId);
		if (
			!clipMedia ||
			!("mediaId" in clipMedia) ||
			clipMedia.mediaId !== mediaId
		)
			throw new AgentToolError({
				code: "CONFLICT",
				message: "That scene analysis is of a different media file",
			});
	}
	const current = analyses({ editor });
	if (replaceAnalysisId) {
		const previous = requireAnalysis({ editor, analysisId: replaceAnalysisId });
		if (previous.mediaId !== mediaId)
			throw new AgentToolError({
				code: "CONFLICT",
				message: "The analysis to replace describes a different media file",
			});
	} else if (current.length >= ANALYSIS_LIMITS.analyses)
		throw new AgentToolError({
			code: "OUT_OF_RANGE",
			message: `A project keeps at most ${ANALYSIS_LIMITS.analyses} analyses; delete or replace one`,
		});
	const analysis: MediaAnalysis = {
		id: replaceAnalysisId ?? generateUUID(),
		mediaId,
		kind: "visual-description",
		schemaVersion: 1,
		origin,
		model: model.trim().slice(0, ANALYSIS_LIMITS.model) || "unknown",
		createdAt: new Date().toISOString(),
		...(sceneJobId ? { sceneJobId } : {}),
		...(language ? { language } : {}),
		segments: segments.map((segment) => ({
			start: segment.start,
			end: segment.end,
			text: segment.text.trim().slice(0, ANALYSIS_LIMITS.text),
			confidence: Math.min(1, Math.max(0, segment.confidence)),
		})),
	};
	execute(
		new SetProjectAnalysesCommand(
			replaceAnalysisId
				? current.map((item) =>
						item.id === replaceAnalysisId ? analysis : item,
					)
				: [...current, analysis],
		),
	);
	return analysis;
}

export function deleteAnalysis({
	editor,
	analysisId,
	execute,
}: {
	editor: EditorCore;
	analysisId: string;
	execute: Execute;
}): void {
	requireAnalysis({ editor, analysisId });
	execute(
		new SetProjectAnalysesCommand(
			analyses({ editor }).filter((item) => item.id !== analysisId),
		),
	);
}

/**
 * Put descriptions on a new top text track where their source spans are
 * visible now. Nothing is inserted when none of them are on the timeline.
 */
export function insertDescriptionCaptions({
	editor,
	analysisId,
	segmentIndexes,
	minConfidence = 0,
	execute,
}: {
	editor: EditorCore;
	analysisId: string;
	segmentIndexes?: number[];
	minConfidence?: number;
	execute: Execute;
}): { trackId: string; captions: DescriptionCaption[] } {
	const analysis = requireAnalysis({ editor, analysisId });
	const outside = segmentIndexes?.find(
		(index) => index < 0 || index >= analysis.segments.length,
	);
	if (outside !== undefined)
		throw new AgentToolError({
			code: "OUT_OF_RANGE",
			message: `Segment ${outside} does not exist (0–${analysis.segments.length - 1})`,
		});
	const captions = mapDescriptionsToTimeline({
		tracks: editor.scenes.getActiveScene().tracks,
		analysis,
		segmentIndexes,
		minConfidence,
	});
	if (captions.length === 0)
		throw new AgentToolError({
			code: "OUT_OF_RANGE",
			message:
				"None of these descriptions are visible on the timeline (media not placed, trimmed away, or below minConfidence)",
		});
	const { trackId, commands } = captionTrackCommands({ editor, captions });
	for (const command of commands) execute(command);
	return { trackId, captions };
}
