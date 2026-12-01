import { z } from "zod";
import { transcriptionJobs } from "@/transcription/jobs";
import { LANGUAGES } from "@/transcription/languages";
import { mapSourceTranscript } from "@/transcription/source-mapping";
import { defineJobTool, defineReadTool } from "../types";

const sourceInput = z
	.object({
		mediaId: z
			.string()
			.min(1)
			.describe("Original media id from get_media_assets"),
		language: z
			.enum(["auto", ...LANGUAGES.map((language) => language.code)])
			.default("auto"),
		modelId: z
			.enum([
				"whisper-tiny",
				"whisper-small",
				"whisper-medium",
				"whisper-large-v3-turbo",
			])
			.default("whisper-small"),
		force: z
			.boolean()
			.default(false)
			.describe("Bypass the local source transcript cache"),
	})
	.strict();
const jobInput = z.object({ jobId: z.string().min(1) }).strict();

export const transcribeMediaTool = defineJobTool({
	name: "transcribe_media",
	description:
		"Start local source speech recognition or load its cache. Returns a job id immediately; does not edit the timeline. First use downloads a model. Poll get_transcription_job, then read get_transcript. Audio stays on this device. This analyzes speech, not video frames.",
	input: sourceInput,
	run: ({ editor, input }) =>
		transcriptionJobs({ editor }).start({ ...input, mode: "transcript" }),
});
export const generateSubtitlesTool = defineJobTool({
	name: "generate_subtitles",
	description:
		"Start a local speech caption job for one original media asset's audible clips on the current timeline. Returns a job id immediately. On completion, adds a text track as ONE undo step only if project, scene and revision are unchanged. Uses source cache and maps trims/speed/repeated clips. Poll get_transcription_job; never claim captions exist until complete. Does not analyze screen actions or video frames.",
	input: sourceInput,
	run: ({ editor, input }) =>
		transcriptionJobs({ editor }).start({ ...input, mode: "captions" }),
});
export const getTranscriptionJobTool = defineReadTool({
	name: "get_transcription_job",
	description:
		"Read a transcription job's running/complete/cancelled/failed state, progress and error. Complete caption jobs include the inserted track id. Without jobId lists recent jobs in the current project/scene. Long jobs may finish after this chat reply; the editor shows progress and cancel controls.",
	input: z.object({ jobId: z.string().min(1).optional() }).strict(),
	run: ({ editor, input }) =>
		input.jobId
			? transcriptionJobs({ editor }).get({ jobId: input.jobId })
			: { jobs: transcriptionJobs({ editor }).getSnapshot() },
});
export const getTranscriptTool = defineReadTool({
	name: "get_transcript",
	description:
		"Read a completed job's word transcript (source seconds) with current timeline mappings. Paginated, up to 500 words. Start transcribe_media to load saved data after reopening the editor. Speech recognition does not describe visible screen actions.",
	input: jobInput.extend({
		offset: z.number().int().nonnegative().default(0),
		limit: z.number().int().min(1).max(500).default(200),
	}),
	run: ({ editor, input }) => {
		const transcript = transcriptionJobs({ editor }).transcript(input);
		const asset = editor.media
			.getAssets()
			.find((asset) => asset.id === transcript.mediaId);
		const mapped = asset
			? mapSourceTranscript({
					tracks: editor.scenes.getActiveScene().tracks,
					asset,
					transcript,
				}).filter(
					(word) =>
						word.wordIndex >= input.offset &&
						word.wordIndex < input.offset + input.limit,
				)
			: [];
		return {
			mediaId: transcript.mediaId,
			language: transcript.language,
			model: transcript.model,
			modelVersion: transcript.modelVersion,
			duration: transcript.duration,
			totalWords: transcript.words.length,
			offset: input.offset,
			words: transcript.words.slice(input.offset, input.offset + input.limit),
			mappings: mapped.slice(0, 500),
			mappingsTruncated: mapped.length > 500,
			revision: editor.command.getRevision(),
		};
	},
});
export const cancelTranscriptionJobTool = defineJobTool({
	name: "cancel_transcription_job",
	description:
		"Cancel a running local transcription/caption job. No timeline edit is made by cancellation. A completed caption edit can be reverted with undo.",
	input: jobInput,
	run: ({ editor, input }) => {
		const jobs = transcriptionJobs({ editor });
		jobs.cancel(input);
		return jobs.get(input);
	},
});
