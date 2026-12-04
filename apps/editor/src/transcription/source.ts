import { z } from "zod";
import type { MediaAsset } from "@/media/types";
import { decodeSourceAudio } from "@/media/audio";
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import type { StorageAdapter } from "@/services/storage/types";
import { transcriptionService } from "@/services/transcription/service";
import { DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "./audio";
import { TRANSCRIPTION_MODELS } from "./models";
import type {
	TranscriptionLanguage,
	TranscriptionModelId,
	TranscriptionProgress,
} from "./types";

// Bump when inference settings, normalization, model weights or the engine change.
export const SOURCE_TRANSCRIPT_VERSION = "transformers-3.8.1-q4-word-v1";
const word = z.object({
	text: z.string(),
	start: z.number().finite().nonnegative(),
	end: z.number().finite().positive(),
});
const transcriptSchema = z
	.object({
		id: z.string(),
		version: z.literal(1),
		projectId: z.string(),
		mediaId: z.string(),
		mediaHash: z.string().regex(/^[a-f0-9]{64}$/),
		modelId: z.string(),
		model: z.string(),
		modelVersion: z.literal(SOURCE_TRANSCRIPT_VERSION),
		language: z.string(),
		duration: z.number().finite().positive(),
		text: z.string(),
		words: z.array(word),
		createdAt: z.string(),
	})
	.superRefine((record, context) => {
		let end = 0;
		for (const word of record.words) {
			if (
				!word.text.trim() ||
				word.start < end ||
				word.end <= word.start ||
				word.end > record.duration
			)
				context.addIssue({
					code: "custom",
					message: "Invalid source word timing",
				});
			end = word.end;
		}
	});
export type SourceTranscript = z.infer<typeof transcriptSchema>;

export function sourceTranscriptCache({
	projectId,
}: {
	projectId: string;
}): StorageAdapter<SourceTranscript> {
	// A rebuildable cache, separate from project schema and portable backups.
	return new IndexedDBAdapter<SourceTranscript>(
		`video-editor-transcripts-${projectId}`,
		"transcripts",
		1,
	);
}

const hashes = new WeakMap<File, Promise<string>>();
async function mediaHash({ file }: { file: File }): Promise<string> {
	let hash = hashes.get(file);
	if (!hash) {
		hash = file
			.arrayBuffer()
			.then((bytes) => crypto.subtle.digest("SHA-256", bytes))
			.then((digest) =>
				Array.from(new Uint8Array(digest), (value) =>
					value.toString(16).padStart(2, "0"),
				).join(""),
			);
		hashes.set(file, hash);
		hash.catch(() => hashes.delete(file));
	}
	return hash;
}

export async function transcribeSource({
	projectId,
	asset,
	modelId,
	language,
	signal,
	onProgress,
	force = false,
	cache = sourceTranscriptCache({ projectId }),
	decode = decodeSourceAudio,
	transcribe = (options) => transcriptionService.transcribe(options),
}: {
	projectId: string;
	asset: MediaAsset;
	modelId: TranscriptionModelId;
	language: TranscriptionLanguage;
	signal: AbortSignal;
	onProgress?: (progress: TranscriptionProgress) => void;
	force?: boolean;
	cache?: StorageAdapter<SourceTranscript>;
	decode?: typeof decodeSourceAudio;
	transcribe?: typeof transcriptionService.transcribe;
}): Promise<{ transcript: SourceTranscript; cached: boolean }> {
	const check = () => {
		if (signal.aborted)
			throw new DOMException("Transcription cancelled", "AbortError");
	};
	check();
	if (asset.type === "image" || asset.hasAudio === false)
		throw new Error("Source has no audio");
	const model = TRANSCRIPTION_MODELS.find((model) => model.id === modelId);
	if (!model) throw new Error("Unknown transcription model");
	onProgress?.({ status: "preparing-audio", progress: 0 });
	const hash = await mediaHash({ file: asset.file });
	check();
	const id = JSON.stringify([
		asset.id,
		hash,
		model.huggingFaceId,
		SOURCE_TRANSCRIPT_VERSION,
		language,
	]);
	if (!force) {
		const stored = transcriptSchema.safeParse(await cache.get(id));
		check();
		if (
			stored.success &&
			stored.data.id === id &&
			stored.data.projectId === projectId &&
			stored.data.mediaId === asset.id &&
			stored.data.mediaHash === hash &&
			stored.data.modelId === modelId &&
			stored.data.model === model.huggingFaceId &&
			stored.data.language === language
		)
			return { transcript: stored.data, cached: true };
	}
	const { samples, sampleRate } = await decode({
		asset,
		sampleRate: DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
	});
	check();
	if (sampleRate !== DEFAULT_TRANSCRIPTION_SAMPLE_RATE)
		throw new Error("Unexpected source sample rate");
	const result = await transcribe({
		audioData: samples,
		modelId,
		language,
		signal,
		onProgress,
	});
	check();
	const transcript = transcriptSchema.parse({
		id,
		version: 1,
		projectId,
		mediaId: asset.id,
		mediaHash: hash,
		modelId,
		model: model.huggingFaceId,
		modelVersion: SOURCE_TRANSCRIPT_VERSION,
		language,
		duration: samples.length / sampleRate,
		text: result.text,
		words: result.words,
		createdAt: new Date().toISOString(),
	});
	await cache.set(id, transcript);
	check();
	return { transcript, cached: false };
}
