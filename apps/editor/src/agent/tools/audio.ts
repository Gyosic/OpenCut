import { z } from "zod";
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
