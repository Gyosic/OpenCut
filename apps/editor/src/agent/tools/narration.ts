import { z } from "zod";
import { narrationJobs } from "@/tts/narration-jobs";
import { MAX_TTS_TEXT } from "@/tts/types";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import { getProjectFps } from "../state";
import { secondsToFrameTime } from "../time";
import { defineJobTool, defineReadTool } from "../types";

const jobInput = z.object({ jobId: z.string().min(1) }).strict();

export const generateNarrationTool = defineJobTool({
	name: "generate_narration",
	description:
		"Start text-to-speech narration: the editor's local server speaks text with the configured engine (a local engine first; a paid API only if the user configured one) and puts the audio on the timeline at start (seconds) as an audio clip, one undo step. Returns a job id immediately; poll get_narration_job for the clip id and its end time. NO_PROVIDER means no speech engine is set up: tell the user (install espeak-ng, set TTS_COMMAND such as Piper, or TTS_OPENAI_MODEL). provider: command|system|openai to force one; voice is engine-specific; speed 0.5–2.",
	input: z
		.object({
			text: z.string().min(1).max(MAX_TTS_TEXT),
			start: z.number().min(0),
			provider: z.enum(["command", "system", "openai"]).optional(),
			voice: z.string().min(1).max(80).optional(),
			speed: z.number().min(0.5).max(2).optional(),
			trackId: z.string().min(1).optional(),
			volumeDb: z.number().min(VOLUME_DB_MIN).max(VOLUME_DB_MAX).optional(),
		})
		.strict(),
	run: ({ editor, input }) =>
		narrationJobs({ editor }).start({
			...input,
			start: secondsToFrameTime({
				seconds: input.start,
				fps: getProjectFps({ editor }),
				field: "start",
			}),
		}),
});

export const getNarrationJobTool = defineReadTool({
	name: "get_narration_job",
	description:
		"Read a narration job: running/complete/cancelled/failed, which provider spoke, and when complete the new audio clip (id, trackId, start, end in seconds).",
	input: jobInput,
	run: ({ editor, input }) => narrationJobs({ editor }).get(input),
});

export const cancelNarrationJobTool = defineJobTool({
	name: "cancel_narration_job",
	description:
		"Cancel a running narration job. Nothing is added to the timeline.",
	input: jobInput,
	run: ({ editor, input }) => {
		const jobs = narrationJobs({ editor });
		jobs.cancel(input);
		return jobs.get(input);
	},
});
