import { z } from "zod";
import { UpdateElementsCommand } from "@/commands/timeline";
import type { TimelineElement } from "@/timeline";
import {
	canHaveTransition,
	findPreviousAdjacent,
	MAX_TRANSITION_SECONDS,
} from "@/timeline/transitions";
import { AgentNoChange, AgentToolError } from "../errors";
import {
	describeElement,
	getProjectFps,
	requireElement,
	requireTracks,
} from "../state";
import { secondsToFrameTime } from "../time";
import { defineEditTool } from "../types";

export const setTransitionTool = defineEditTool({
	name: "set_transition",
	description:
		"Set the transition INTO each clip from the clip that ends where it starts on the same track: crossfade (the previous clip dissolves into this one) or dip (fade out to the background and back in), or none to remove it. Clip timing does not change. Works on video and image clips. All clips change in one undoable step.",
	input: z.object({
		clipIds: z.array(z.string().min(1)).min(1).max(100),
		type: z.enum(["crossfade", "dip", "none"]),
		duration: z
			.number()
			.positive()
			.max(MAX_TRANSITION_SECONDS)
			.optional()
			.describe("Seconds, default 0.5. Must fit inside the clip"),
	}),
	run: ({ editor, input, tx }) => {
		const fps = getProjectFps({ editor });
		const tracks = requireTracks({ editor });
		const duration =
			input.type === "none"
				? 0
				: secondsToFrameTime({
						seconds: input.duration ?? 0.5,
						fps,
						field: "duration",
					});
		if (input.type !== "none" && duration <= 0)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "duration is shorter than one frame",
			});
		const updates = input.clipIds.flatMap((clipId) => {
			const { track, element } = requireElement({ tracks, clipId });
			if (!canHaveTransition(element))
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip ${clipId} is a ${element.type} clip; transitions work on video and image clips`,
				});
			if (input.type === "none") {
				if (!element.transitionIn) return [];
				return [
					{
						trackId: track.id,
						elementId: element.id,
						patch: { transitionIn: undefined } as Partial<TimelineElement>,
					},
				];
			}
			if (duration > element.duration)
				throw new AgentToolError({
					code: "OUT_OF_RANGE",
					message: `The transition (${input.duration ?? 0.5}s) is longer than clip ${clipId}`,
				});
			const previous = findPreviousAdjacent({
				elements: track.elements,
				element,
			});
			if (input.type === "crossfade" && !previous)
				throw new AgentToolError({
					code: "CONFLICT",
					message: `No clip ends where ${clipId} starts on its track, so there is nothing to crossfade from. Use dip to fade in, or move the clips together first.`,
				});
			const next = { type: input.type, duration };
			if (
				element.transitionIn?.type === next.type &&
				element.transitionIn.duration === next.duration
			)
				return [];
			return [
				{
					trackId: track.id,
					elementId: element.id,
					patch: { transitionIn: next } as Partial<TimelineElement>,
				},
			];
		});
		if (updates.length === 0)
			throw new AgentNoChange("The clips already have that transition");
		tx.run(new UpdateElementsCommand({ updates }));
		const after = requireTracks({ editor });
		return {
			clips: input.clipIds.map((clipId) => {
				const { track, element } = requireElement({ tracks: after, clipId });
				return describeElement({ element, trackId: track.id });
			}),
		};
	},
});
