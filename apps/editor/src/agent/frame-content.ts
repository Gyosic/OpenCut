import { z } from "zod";

export const MAX_IMAGE_BASE64 = 400_000;
export const MAX_REQUEST_IMAGES = 6;
export const toolImageSchema = z.object({
	mimeType: z.literal("image/jpeg"),
	data: z
		.string()
		.min(4)
		.max(MAX_IMAGE_BASE64)
		.regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
});
export type ToolImage = z.infer<typeof toolImageSchema>;
export const sceneFrameOutputSchema = z.object({
	jobId: z.string().min(1),
	frames: z
		.array(
			toolImageSchema.extend({
				sceneIndex: z.number().int().min(0).max(99),
				start: z.number().finite(),
				end: z.number().finite(),
				sourceTime: z.number().finite(),
				timelineTime: z.number().finite(),
			}),
		)
		.min(1)
		.max(3),
});

/** Never serialize image bytes as model text or chat event/history data. */
export function splitFrameResult<
	T extends { ok: boolean; tool?: unknown; output?: unknown },
>({ result }: { result: T }) {
	if (!result.ok || result.tool !== "get_scene_frames")
		return { result, images: [] as ToolImage[] };
	const output = sceneFrameOutputSchema.parse(result.output);
	return {
		result: {
			...result,
			output: {
				jobId: output.jobId,
				frames: output.frames.map(({ data: _data, ...frame }) => frame),
			},
		},
		images: output.frames.map(({ mimeType, data }) => ({ mimeType, data })),
		sceneFrames: {
			jobId: output.jobId,
			sceneIndexes: output.frames.map((frame) => frame.sceneIndex),
		},
	};
}
