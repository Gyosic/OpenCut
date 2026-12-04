import { z } from "zod";
import { buildSoundEffectCommand } from "@/sounds/local/insert";
import {
	getLocalSoundEffect,
	LOCAL_SOUND_EFFECTS,
	searchLocalSoundEffects,
} from "@/sounds/local/synth";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import { AgentToolError } from "../errors";
import {
	describeElement,
	elementEnd,
	findElement,
	getProjectFps,
	requireTrack,
	requireTracks,
} from "../state";
import { secondsToFrameTime } from "../time";
import { defineEditTool, defineReadTool } from "../types";

export const listSoundEffectsTool = defineReadTool({
	name: "list_sound_effects",
	description:
		"List the built-in sound effects (generated on this device, free to use, no download): id, name, Korean name, category (transition/ui/impact/foley), duration in seconds and keywords. query filters by id, name or keyword (Korean works too).",
	input: z.object({ query: z.string().max(100).optional() }).strict(),
	run: ({ input }) => ({
		effects: searchLocalSoundEffects({ query: input.query ?? "" }),
	}),
});

export const addSoundEffectTool = defineEditTool({
	name: "add_sound_effect",
	description:
		"Put a built-in sound effect on the timeline at start (seconds) as an audio clip, e.g. whoosh on a cut, pop when a caption appears, ding on a key point. effectId comes from list_sound_effects. Goes on a free audio track unless trackId (an audio track) is given. volumeDb sets the clip volume (0 = as generated, peaks at -3 dBFS).",
	input: z
		.object({
			effectId: z
				.string()
				.min(1)
				.describe(
					`One of: ${LOCAL_SOUND_EFFECTS.map((effect) => effect.id).join(", ")}`,
				),
			start: z.number().min(0),
			trackId: z.string().min(1).optional(),
			volumeDb: z.number().min(VOLUME_DB_MIN).max(VOLUME_DB_MAX).optional(),
		})
		.strict(),
	run: ({ editor, input, tx }) => {
		const tracks = requireTracks({ editor });
		const fps = getProjectFps({ editor });
		const start = secondsToFrameTime({
			seconds: input.start,
			fps,
			field: "start",
		});
		const effect = getLocalSoundEffect({ id: input.effectId });
		if (!effect)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message: `Unknown sound effect "${input.effectId}". Call list_sound_effects for ids.`,
			});
		if (input.trackId) {
			const { track } = requireTrack({ tracks, trackId: input.trackId });
			if (track.type !== "audio")
				throw new AgentToolError({
					code: "CONFLICT",
					message: `Track "${track.id}" is a ${track.type} track, not an audio track`,
				});
			const end =
				start +
				secondsToFrameTime({
					seconds: effect.duration,
					fps,
					field: "duration",
				});
			const overlap = track.elements.find(
				(element) => start < elementEnd({ element }) && element.startTime < end,
			);
			if (overlap)
				throw new AgentToolError({
					code: "CONFLICT",
					message: `The sound would overlap "${overlap.name}" (${overlap.id}) on that track`,
				});
		}
		const built = buildSoundEffectCommand({
			editor,
			effectId: input.effectId,
			start,
			trackId: input.trackId,
			volumeDb: input.volumeDb,
		});
		if (!built)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "Open a project first",
			});
		tx.run(built.command);
		const inserted = findElement({
			tracks: requireTracks({ editor }),
			clipId: built.insert.getElementId(),
		});
		if (!inserted)
			throw new AgentToolError({
				code: "CONFLICT",
				message: "The sound effect could not be placed on the timeline",
			});
		return describeElement({
			element: inserted.element,
			trackId: inserted.track.id,
		});
	},
});
