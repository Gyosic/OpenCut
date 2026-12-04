import type { TranscriptionModel, TranscriptionModelId } from "./types";

export const TRANSCRIPTION_MODELS: TranscriptionModel[] = [
	{
		id: "whisper-tiny",
		name: "Tiny",
		huggingFaceId: "onnx-community/whisper-tiny_timestamped",
		description: "Fastest; inaccurate for Korean (~25% CER in T6.9)",
	},
	{
		id: "whisper-small",
		name: "Small",
		huggingFaceId: "onnx-community/whisper-small_timestamped",
		description: "Balanced default (~7% Korean CER)",
	},
	{
		id: "whisper-medium",
		name: "Medium",
		huggingFaceId: "onnx-community/whisper-medium_timestamped",
		description: "Most accurate for Korean (~5% CER), slowest",
	},
	{
		id: "whisper-large-v3-turbo",
		name: "Large v3 Turbo",
		huggingFaceId: "onnx-community/whisper-large-v3-turbo_timestamped",
		description: "Fast on WebGPU; skipped a Korean sentence in T6.9",
	},
];

export const DEFAULT_TRANSCRIPTION_MODEL: TranscriptionModelId =
	"whisper-small";
