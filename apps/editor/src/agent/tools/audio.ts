import { z } from "zod";
import { duckingJobs, MAX_DUCK_CLIPS } from "@/media/ducking-jobs";
import { loudnessJobs, MAX_NORMALIZE_CLIPS } from "@/media/loudness-jobs";
import { defineJobTool, defineReadTool } from "../types";

const jobInput = z.object({ jobId: z.string().min(1) }).strict();

export const normalizeLoudnessTool = defineJobTool({
	name: "normalize_loudness",
	description:
		"Start local loudness normalization (EBU R128 / BS.1770 integrated loudness) for audio or video clips. Measures each clip's trimmed source audio on this device, then sets each clip's volumeDb so it reaches targetLufs without its sample peak passing peakCeilingDb. All clips change in ONE undo step, only if the timeline is unchanged when measuring ends. Returns a job id immediately; poll get_loudness_job and never claim the result before it is complete. Typical targets: -14 (online video), -16 (speech/podcast), -23 (broadcast). Clips with volume keyframes or library audio are rejected.",
	input: z
		.object({
			clipIds: z.array(z.string().min(1)).min(1).max(MAX_NORMALIZE_CLIPS),
			targetLufs: z.number().min(-40).max(-5).default(-16),
			peakCeilingDb: z.number().min(-12).max(0).default(-1),
		})
		.strict(),
	run: ({ editor, input }) => loudnessJobs({ editor }).start(input),
});

export const getLoudnessJobTool = defineReadTool({
	name: "get_loudness_job",
	description:
		"Read a loudness normalization job: running/complete/cancelled/failed, progress, and per clip the measured LUFS, sample peak, volumeDb before/after and whether the peak ceiling or volume range limited the gain. A STALE_REVISION failure means the timeline changed while measuring: start again.",
	input: jobInput,
	run: ({ editor, input }) => loudnessJobs({ editor }).get(input),
});

export const cancelLoudnessJobTool = defineJobTool({
	name: "cancel_loudness_job",
	description:
		"Cancel a running loudness normalization job. Nothing changes on the timeline when it is cancelled.",
	input: jobInput,
	run: ({ editor, input }) => {
		const jobs = loudnessJobs({ editor });
		jobs.cancel(input);
		return jobs.get(input);
	},
});

export const duckMusicTool = defineJobTool({
	name: "duck_music",
	description:
		"Start BGM ducking: lower music clips while anything else on the timeline makes sound (speech, narration). Mixes down every clip except the given music clips on this device, finds the sound, then writes a volume envelope (volume keyframes: duckDb lower during speech, attack/release ramps) on each music clip in ONE undo step, only if the timeline is unchanged when analysis ends. Returns a job id immediately; poll get_ducking_job. Clips with volume keyframes need replaceKeyframes: true.",
	input: z
		.object({
			clipIds: z.array(z.string().min(1)).min(1).max(MAX_DUCK_CLIPS),
			duckDb: z.number().min(-40).max(-1).default(-12),
			attack: z.number().min(0).max(3).default(0.2),
			release: z.number().min(0).max(5).default(0.5),
			thresholdDb: z.number().min(-70).max(-10).default(-40),
			replaceKeyframes: z.boolean().default(false),
		})
		.strict(),
	run: ({ editor, input }) => duckingJobs({ editor }).start(input),
});

export const getDuckingJobTool = defineReadTool({
	name: "get_ducking_job",
	description:
		"Read a ducking job: running/complete/cancelled/failed, the detected sound ranges (seconds) and per music clip how many volume keyframes were written and how many seconds are ducked. STALE_REVISION means the timeline changed while analysing: start again.",
	input: jobInput,
	run: ({ editor, input }) => duckingJobs({ editor }).get(input),
});

export const cancelDuckingJobTool = defineJobTool({
	name: "cancel_ducking_job",
	description:
		"Cancel a running ducking job. Nothing changes on the timeline when it is cancelled.",
	input: jobInput,
	run: ({ editor, input }) => {
		const jobs = duckingJobs({ editor });
		jobs.cancel(input);
		return jobs.get(input);
	},
});
