import { z } from "zod";
import { trackingJobs } from "@/vision/tracking-jobs";
import { defineEditTool, defineJobTool, defineReadTool } from "../types";

const jobInput = z.object({ jobId: z.string().min(1) }).strict();
const mosaicOptions = {
	blockSize: z.number().min(2).max(200).default(24),
	shape: z.enum(["ellipse", "rectangle"]).default("ellipse"),
	padding: z
		.number()
		.min(0)
		.max(1)
		.default(0.2)
		.describe("Extra margin around each box, as a fraction of its size"),
};

export const trackObjectsTool = defineJobTool({
	name: "track_objects",
	description:
		'Start face or object tracking on a video or image clip, on this device (models download once, frames never leave the computer). kind face = faces (OpenCV YuNet); kind object = COCO objects such as person, car, dog, laptop, cell phone (YOLOS-tiny), optionally limited by labels. Samples fps frames per second (default 5). With apply: "mosaic" it also blurs every tracked subject with a moving mosaic in one undo step (privacy: hide faces or plates). Returns a job id; poll get_tracking_job for tracks (id, label, time range, first box). Use apply_tracked_mosaic to blur only some tracks.',
	input: z
		.object({
			clipId: z.string().min(1),
			kind: z.enum(["face", "object"]),
			labels: z.array(z.string().min(1)).max(20).optional(),
			fps: z.number().min(0.5).max(15).default(5),
			minScore: z.number().min(0.1).max(0.99).optional(),
			apply: z.enum(["mosaic"]).optional(),
			...mosaicOptions,
		})
		.strict(),
	run: ({ editor, input }) =>
		trackingJobs({ editor }).start({ ...input, apply: input.apply ?? null }),
});

export const getTrackingJobTool = defineReadTool({
	name: "get_tracking_job",
	description:
		"Read a tracking job: running/complete/cancelled/failed, progress in frames, and the tracks found (id, label, score, start/end in clip seconds, samples, first box as fractions of the frame), plus applied mosaic effect ids.",
	input: jobInput,
	run: ({ editor, input }) => trackingJobs({ editor }).get(input),
});

export const cancelTrackingJobTool = defineJobTool({
	name: "cancel_tracking_job",
	description:
		"Cancel a running tracking job. Nothing changes on the timeline.",
	input: jobInput,
	run: ({ editor, input }) => {
		const jobs = trackingJobs({ editor });
		jobs.cancel(input);
		return jobs.get(input);
	},
});

export const applyTrackedMosaicTool = defineEditTool({
	name: "apply_tracked_mosaic",
	description:
		"Blur tracks from a finished tracking job with a moving mosaic that follows each subject (all tracks when trackIds is omitted). One mosaic effect per track with keyframed region; outside the time a subject is seen nothing is blurred. Fails with STALE_REVISION if the clip was trimmed or retimed since tracking.",
	input: z
		.object({
			jobId: z.string().min(1),
			trackIds: z.array(z.number().int().min(1)).max(50).optional(),
			...mosaicOptions,
		})
		.strict(),
	run: ({ editor, input, tx }) =>
		trackingJobs({ editor }).applyMosaic({
			...input,
			execute: (command) => {
				tx.run(command);
			},
		}),
});
