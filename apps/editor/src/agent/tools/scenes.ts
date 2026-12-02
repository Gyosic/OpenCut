import { z } from "zod";
import { sceneJobs } from "@/vision/scene-jobs";
import { defineEditTool, defineJobTool, defineReadTool } from "../types";

const jobInput = z.object({ jobId: z.string().min(1) }).strict();
export const detectScenesTool = defineJobTool({
	name: "detect_scenes",
	description:
		"Detect visual scene-cut candidates in a video clip on this device (no model, upload or API key). Returns a job id immediately; poll get_scene_job. Uses sampled spatial colour changes, not semantic understanding: flashes and motion can cause false cuts, subtle screen actions may be missed. Does not edit the timeline.",
	input: z
		.object({
			clipId: z.string().min(1),
			interval: z
				.number()
				.min(0.1)
				.max(5)
				.default(0.5)
				.describe(
					"Sample interval in clip seconds; widened for clips needing over 1200 samples",
				),
			threshold: z.number().min(0.01).max(1).default(0.45),
			minScene: z.number().min(0.1).max(60).default(0.5),
		})
		.strict(),
	run: ({ editor, input }) => sceneJobs({ editor }).start(input),
});
export const getSceneJobTool = defineReadTool({
	name: "get_scene_job",
	description:
		"Read scene analysis progress/status, stale flag and candidates; omit jobId to list recent jobs in this project and scene. Scenes have clip-local start/end, sourceStart/sourceEnd, timelineStart/timelineEnd and representative timestamps. Does not return image bytes or descriptions; Use get_scene_frames only after the user explicitly enables frame sharing to inspect representative images. A stale result must be reanalysed before editing.",
	input: z.object({ jobId: z.string().min(1).optional() }).strict(),
	run: ({ editor, input }) => {
		const jobs = sceneJobs({ editor });
		return input.jobId
			? jobs.get({ jobId: input.jobId })
			: { jobs: jobs.getSnapshot().map((job) => jobs.get({ jobId: job.id })) };
	},
});
export const cancelSceneJobTool = defineJobTool({
	name: "cancel_scene_job",
	description: "Cancel scene analysis without changing the timeline.",
	input: jobInput,
	run: ({ editor, input }) => {
		const jobs = sceneJobs({ editor });
		jobs.cancel(input);
		return jobs.get(input);
	},
});
export const splitAtScenesTool = defineEditTool({
	name: "split_at_scenes",
	description:
		"Split the analysed video clip at its reviewed scene-cut candidates, in ONE undo step. Other tracks, clip positions and total duration are unchanged. Fails STALE_REVISION when the source or clip timing changed. Detection is approximate; review the candidates before requesting this edit.",
	input: jobInput,
	run: ({ editor, input, tx }) =>
		sceneJobs({ editor }).split({
			...input,
			execute: (command) => tx.run(command),
		}),
});

export const getSceneFramesTool = defineReadTool({
	name: "get_scene_frames",
	description:
		"Get 1–3 representative JPEG images of detected scenes (zero-based indexes) plus source and timeline timestamps. Requires the user to enable AI frame sharing for this specific completed analysis in the Scene analysis panel; an agent cannot grant permission. PERMISSION_DENIED means ask the user to enable it. A still image does not prove the actions between frames. No timeline changes.",
	input: z
		.object({
			jobId: z.string().min(1),
			sceneIndexes: z.array(z.number().int().min(0).max(99)).min(1).max(3),
		})
		.strict(),
	run: ({ editor, input }) => sceneJobs({ editor }).getFrames(input),
});
