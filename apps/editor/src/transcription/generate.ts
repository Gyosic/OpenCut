import type { EditorCore } from "@/core";
import { extractTimelineAudio } from "@/media/mediabunny";
import { decodeAudioToFloat32 } from "@/media/audio";
import { transcriptionService } from "@/services/transcription/service";
import { insertCaptionChunksAsTextTrack } from "@/subtitles/insert";
import { buildCaptionChunks } from "./caption";
import { DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "./audio";
import type {
	TranscriptionLanguage,
	TranscriptionModelId,
	TranscriptionProgress,
} from "./types";

export class TranscriptionJobError extends Error {
	constructor(public readonly code: "STALE_TRANSCRIPTION" | "NO_CAPTIONS") {
		super(code);
	}
}

/** Inference uses a snapshot; no edit is made until the same scene/revision is confirmed. */
export async function generateTimelineCaptions({
	editor,
	language,
	modelId,
	signal,
	onProgress,
	extractAudio = extractTimelineAudio,
	decodeAudio = decodeAudioToFloat32,
	transcribe = (options) => transcriptionService.transcribe(options),
}: {
	editor: EditorCore;
	language: TranscriptionLanguage;
	modelId: TranscriptionModelId;
	signal: AbortSignal;
	onProgress?: (progress: TranscriptionProgress) => void;
	extractAudio?: typeof extractTimelineAudio;
	decodeAudio?: typeof decodeAudioToFloat32;
	transcribe?: typeof transcriptionService.transcribe;
}) {
	const projectId = editor.project.getActive().metadata.id;
	const scene = editor.scenes.getActiveScene();
	const sceneId = scene.id;
	const revision = editor.command.getRevision();
	const tracks = structuredClone(scene.tracks);
	const mediaAssets = [...editor.media.getAssets()];
	const totalDuration = editor.timeline.getTotalDuration();
	const check = () => {
		if (signal.aborted)
			throw new DOMException("Transcription cancelled", "AbortError");
		if (
			editor.project.getActiveOrNull()?.metadata.id !== projectId ||
			editor.scenes.getActiveSceneOrNull()?.id !== sceneId ||
			editor.command.getRevision() !== revision
		)
			throw new TranscriptionJobError("STALE_TRANSCRIPTION");
	};
	check();
	onProgress?.({ status: "extracting-audio", progress: 0 });
	const audioBlob = await extractAudio({ tracks, mediaAssets, totalDuration });
	check();
	onProgress?.({ status: "preparing-audio", progress: 0 });
	const { samples } = await decodeAudio({
		audioBlob,
		sampleRate: DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
	});
	check();
	const result = await transcribe({
		audioData: samples,
		language,
		modelId,
		signal,
		onProgress,
	});
	check();
	onProgress?.({ status: "generating-captions", progress: 0 });
	const captions = buildCaptionChunks({
		segments: result.segments,
		words: result.words,
		audioDuration: samples.length / DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
	});
	if (captions.length === 0) throw new TranscriptionJobError("NO_CAPTIONS");
	const trackId = insertCaptionChunksAsTextTrack({ editor, captions });
	return {
		trackId,
		captionCount: captions.length,
		wordCount: result.words.length,
	};
}
