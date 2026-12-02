import { z } from "zod";
import { mapDescriptionsToTimeline } from "@/project/analyses";
import {
	deleteAnalysis,
	insertDescriptionCaptions,
	requireAnalysis,
	saveVisualDescriptions,
} from "@/project/analysis-actions";
import type { MediaAnalysis } from "@/project/types";
import { AgentToolError } from "../errors";
import { requireElement, requireProject, requireTracks } from "../state";
import { defineEditTool, defineReadTool } from "../types";

const segment = z
	.object({
		sourceStart: z.number().finite().min(0),
		sourceEnd: z.number().finite().positive(),
		text: z.string().trim().min(1).max(300),
		confidence: z
			.number()
			.min(0)
			.max(1)
			.describe("Your own 0–1 certainty that the description is right"),
	})
	.strict();

function describeAnalysis({
	analysis,
	timeline,
}: {
	analysis: MediaAnalysis;
	timeline?: ReturnType<typeof mapDescriptionsToTimeline>;
}) {
	return {
		id: analysis.id,
		mediaId: analysis.mediaId,
		model: analysis.model,
		origin: analysis.origin,
		createdAt: analysis.createdAt,
		...(analysis.sceneJobId ? { sceneJobId: analysis.sceneJobId } : {}),
		...(analysis.language ? { language: analysis.language } : {}),
		segments: analysis.segments.map((item, index) => ({
			index,
			sourceStart: item.start,
			sourceEnd: item.end,
			text: item.text,
			confidence: item.confidence,
			...(timeline
				? {
						onTimeline: timeline
							.filter((caption) => caption.segmentIndex === index)
							.map((caption) => ({
								clipId: caption.clipId,
								start: caption.startTime,
								end: caption.startTime + caption.duration,
							})),
					}
				: {}),
		})),
	};
}

export const saveVisualDescriptionsTool = defineEditTool({
	name: "save_visual_descriptions",
	description:
		"Save your structured description of what is visible in a video's source, so it is kept with the project (backups included) and can become reviewed subtitles. Describe only what you actually inspected (e.g. via get_scene_frames); still frames do not prove actions between them, so lower confidence accordingly. Segments are SOURCE seconds (sourceStart/sourceEnd from get_scene_job), in order, without overlap. Give your model name. Does not touch the timeline; undoable.",
	input: z
		.object({
			clipId: z
				.string()
				.min(1)
				.optional()
				.describe("A clip of the video; or give mediaId"),
			mediaId: z.string().min(1).optional(),
			model: z.string().trim().min(1).max(100),
			language: z.string().min(2).max(35).optional(),
			sceneJobId: z
				.string()
				.min(1)
				.optional()
				.describe(
					"Scene analysis the description is based on; must still be current",
				),
			replaceAnalysisId: z.string().min(1).optional(),
			segments: z.array(segment).min(1).max(200),
		})
		.strict()
		.refine((value) => Boolean(value.clipId) !== Boolean(value.mediaId), {
			message: "Give exactly one of clipId or mediaId",
		}),
	run: ({ editor, input, tx }) => {
		let mediaId = input.mediaId;
		if (input.clipId) {
			const { element } = requireElement({
				tracks: requireTracks({ editor }),
				clipId: input.clipId,
			});
			if (element.type !== "video")
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip ${input.clipId} is a ${element.type} clip, not a video`,
				});
			mediaId = element.mediaId;
		}
		const analysis = saveVisualDescriptions({
			editor,
			mediaId: mediaId as string,
			model: input.model,
			language: input.language,
			sceneJobId: input.sceneJobId,
			replaceAnalysisId: input.replaceAnalysisId,
			segments: input.segments.map((item) => ({
				start: item.sourceStart,
				end: item.sourceEnd,
				text: item.text,
				confidence: item.confidence,
			})),
			execute: (command) => tx.run(command),
		});
		return describeAnalysis({ analysis });
	},
});

export const getVisualDescriptionsTool = defineReadTool({
	name: "get_visual_descriptions",
	description:
		"List saved visual descriptions (all, or of one media file / analysis), with model, confidence and where each segment is visible on the current timeline. Read-only.",
	input: z
		.object({
			mediaId: z.string().min(1).optional(),
			analysisId: z.string().min(1).optional(),
		})
		.strict(),
	run: ({ editor, input }) => {
		const project = requireProject({ editor });
		const tracks = requireTracks({ editor });
		const list = input.analysisId
			? [requireAnalysis({ editor, analysisId: input.analysisId })]
			: (project.analyses ?? []).filter(
					(analysis) => !input.mediaId || analysis.mediaId === input.mediaId,
				);
		return {
			analyses: list.map((analysis) =>
				describeAnalysis({
					analysis,
					timeline: mapDescriptionsToTimeline({ tracks, analysis }),
				}),
			),
		};
	},
});

export const insertDescriptionCaptionsTool = defineEditTool({
	name: "insert_description_captions",
	description:
		"Put saved visual descriptions on a NEW top text track as subtitles, wherever their source spans are visible on the timeline now (split/trimmed/retimed clips handled). Optionally only some segment indexes or a minimum confidence. ONE undo step. Show the user the descriptions first; they are model output.",
	input: z
		.object({
			analysisId: z.string().min(1),
			segmentIndexes: z
				.array(z.number().int().min(0))
				.min(1)
				.max(200)
				.optional(),
			minConfidence: z.number().min(0).max(1).default(0),
		})
		.strict(),
	run: ({ editor, input, tx }) => {
		const { trackId, captions } = insertDescriptionCaptions({
			editor,
			...input,
			execute: (command) => tx.run(command),
		});
		return {
			trackId,
			captions: captions.map((caption) => ({
				segmentIndex: caption.segmentIndex,
				start: caption.startTime,
				end: caption.startTime + caption.duration,
				text: caption.text,
			})),
		};
	},
});

export const deleteVisualDescriptionsTool = defineEditTool({
	name: "delete_visual_descriptions",
	description:
		"Delete a saved visual description analysis. Subtitles already inserted stay. Undoable.",
	input: z.object({ analysisId: z.string().min(1) }).strict(),
	run: ({ editor, input, tx }) => {
		deleteAnalysis({
			editor,
			analysisId: input.analysisId,
			execute: (command) => tx.run(command),
		});
		return { deleted: input.analysisId };
	},
});
