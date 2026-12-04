import { z } from "zod";
import { calculateTotalDuration } from "@/timeline";
import { AgentToolError } from "../errors";
import {
	canvasSizeOf,
	describeElement,
	describeTimeline,
	findElement,
	listTracks,
	requireProject,
	requireTracks,
} from "../state";
import { frameTimeToSeconds } from "../time";
import { defineHistoryTool, defineReadTool } from "../types";

const emptyInput = z.object({}).strict();

export const getProjectStateTool = defineReadTool({
	name: "get_project_state",
	description:
		"Summary of the open project: name, frame rate, canvas size, total duration (seconds), track/clip counts, undo availability and the current revision. Pass the revision back as expectedRevision when editing to detect concurrent changes.",
	input: emptyInput,
	run: ({ editor }) => {
		const project = requireProject({ editor });
		const tracks = requireTracks({ editor });
		const trackList = listTracks({ tracks });
		const { fps, canvasSize } = project.settings;
		return {
			projectId: project.metadata.id,
			name: project.metadata.name,
			fps: fps.numerator / fps.denominator,
			canvas: { width: canvasSize.width, height: canvasSize.height },
			durationSeconds: frameTimeToSeconds({
				time: calculateTotalDuration({ tracks }),
			}),
			trackCount: trackList.length,
			clipCount: trackList.reduce(
				(total, { track }) => total + track.elements.length,
				0,
			),
			mediaAssetCount: editor.media.getAssets().length,
			canUndo: editor.command.canUndo(),
			canRedo: editor.command.canRedo(),
			rippleEnabled: editor.command.isRippleEnabled,
			revision: editor.command.getRevision(),
		};
	},
});

export const getTimelineTool = defineReadTool({
	name: "get_timeline",
	description:
		"All tracks in display order (overlay tracks top to bottom, then the main video track, then audio tracks) with their clips. Clip times are seconds on the timeline; sourceIn is the offset into the source media. Text clips include their text and style.",
	input: emptyInput,
	run: ({ editor }) => {
		const tracks = requireTracks({ editor });
		return {
			revision: editor.command.getRevision(),
			durationSeconds: frameTimeToSeconds({
				time: calculateTotalDuration({ tracks }),
			}),
			tracks: describeTimeline({
				tracks,
				canvasSize: canvasSizeOf({ editor }),
			}),
		};
	},
});

export const getMediaAssetsTool = defineReadTool({
	name: "get_media_assets",
	description:
		"Media files imported into the project library (video, audio, image) with id, name, type, duration (seconds), resolution and fps. Library assets are not on the timeline until inserted.",
	input: emptyInput,
	run: ({ editor }) => {
		requireProject({ editor });
		return {
			assets: editor.media
				.getAssets()
				.filter((asset) => !asset.ephemeral)
				.map((asset) => ({
					id: asset.id,
					name: asset.name,
					type: asset.type,
					...(asset.duration !== undefined ? { duration: asset.duration } : {}),
					...(asset.width && asset.height
						? { width: asset.width, height: asset.height }
						: {}),
					...(asset.fps ? { fps: asset.fps } : {}),
					...(asset.hasAudio !== undefined ? { hasAudio: asset.hasAudio } : {}),
				})),
		};
	},
});

export const getSelectedClipsTool = defineReadTool({
	name: "get_selected_clips",
	description:
		"Clips the user currently has selected in the timeline. Use this to resolve requests like 'this clip' or 'the selected part'.",
	input: emptyInput,
	run: ({ editor }) => {
		const tracks = requireTracks({ editor });
		const clips = editor.selection
			.getSelectedElements()
			.map(({ elementId }) => findElement({ tracks, clipId: elementId }))
			.filter((located) => located !== null)
			.map(({ element, track }) =>
				describeElement({
					element,
					trackId: track.id,
					canvasSize: canvasSizeOf({ editor }),
				}),
			);
		return { clips };
	},
});

export const getCurrentPlayheadTool = defineReadTool({
	name: "get_current_playhead",
	description:
		"Current playhead position in seconds. Use it to resolve 'here' or 'the current position'.",
	input: emptyInput,
	run: ({ editor }) => {
		requireProject({ editor });
		return {
			time: frameTimeToSeconds({ time: editor.playback.getCurrentTime() }),
		};
	},
});

export const undoTool = defineHistoryTool({
	name: "undo",
	description:
		"Undo the most recent edit (manual or AI). An AI tool call or applied edit plan is a single undo step.",
	input: emptyInput,
	run: ({ editor }) => {
		requireProject({ editor });
		if (!editor.command.canUndo()) {
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "Nothing to undo",
			});
		}
		editor.command.undo();
		return { undone: true, canUndo: editor.command.canUndo() };
	},
});

export const redoTool = defineHistoryTool({
	name: "redo",
	description: "Redo the most recently undone edit.",
	input: emptyInput,
	run: ({ editor }) => {
		requireProject({ editor });
		if (!editor.command.canRedo()) {
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "Nothing to redo",
			});
		}
		editor.command.redo();
		return { redone: true, canRedo: editor.command.canRedo() };
	},
});
