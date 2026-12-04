import type {
	TranscriptionLanguage,
	TranscriptionResult,
	TranscriptionProgress,
	TranscriptionModelId,
} from "@/transcription/types";
import {
	DEFAULT_TRANSCRIPTION_MODEL,
	TRANSCRIPTION_MODELS,
} from "@/transcription/models";
import type { WorkerMessage, WorkerResponse } from "./worker";

type ProgressCallback = (progress: TranscriptionProgress) => void;

/** One local recognition job at a time; cancellation also stops model loading. */
export class TranscriptionService {
	private worker: Worker | null = null;
	private currentModelId: TranscriptionModelId | null = null;
	private initialized = false;
	private busy = false;
	private cancelActive: (() => void) | null = null;
	private readonly createWorker: () => Worker;

	constructor({
		createWorker = () =>
			new Worker(new URL("./worker.ts", import.meta.url), {
				type: "module",
				name: "opencut-transcription",
			}),
	}: { createWorker?: () => Worker } = {}) {
		this.createWorker = createWorker;
	}

	async transcribe({
		audioData,
		language = "auto",
		modelId = DEFAULT_TRANSCRIPTION_MODEL,
		onProgress,
		signal,
	}: {
		audioData: Float32Array;
		language?: TranscriptionLanguage;
		modelId?: TranscriptionModelId;
		onProgress?: ProgressCallback;
		signal?: AbortSignal;
	}): Promise<TranscriptionResult> {
		if (signal?.aborted)
			throw new DOMException("Transcription cancelled", "AbortError");
		if (this.busy) throw new Error("Another transcription is still running");
		if (audioData.length === 0) throw new Error("No audio to transcribe");
		const model = TRANSCRIPTION_MODELS.find((item) => item.id === modelId);
		if (!model) throw new Error(`Unknown model: ${modelId}`);
		this.busy = true;
		try {
			if (!this.worker || this.currentModelId !== modelId) {
				this.disposeWorker();
				this.worker = this.createWorker();
				this.currentModelId = modelId;
			}
			const worker = this.worker;
			return await new Promise<TranscriptionResult>((resolve, reject) => {
				let settled = false;
				const cleanup = () => {
					worker.removeEventListener("message", onMessage);
					worker.removeEventListener("error", onError);
					signal?.removeEventListener("abort", cancel);
					this.cancelActive = null;
				};
				const fail = (error: Error) => {
					if (settled) return;
					settled = true;
					cleanup();
					this.disposeWorker();
					reject(error);
				};
				const cancel = () =>
					fail(new DOMException("Transcription cancelled", "AbortError"));
				const onError = (event: ErrorEvent) =>
					fail(new Error(event.message || "Transcription worker failed"));
				const startRecognition = () => {
					onProgress?.({ status: "transcribing", progress: 0 });
					worker.postMessage({
						type: "transcribe",
						audio: audioData,
						language,
					} satisfies WorkerMessage);
				};
				const onMessage = ({ data }: MessageEvent<WorkerResponse>) => {
					if (settled) return;
					try {
						switch (data.type) {
							case "init-progress":
								onProgress?.({
									status: "loading-model",
									progress: data.progress,
								});
								break;
							case "init-complete":
								this.initialized = true;
								startRecognition();
								break;
							case "transcribe-progress":
								onProgress?.({
									status: "transcribing",
									progress: data.progress,
								});
								break;
							case "transcribe-complete":
								settled = true;
								cleanup();
								resolve({
									text: data.text,
									segments: data.segments,
									words: data.words,
									language,
								});
								break;
							case "init-error":
							case "transcribe-error":
								fail(new Error(data.error));
								break;
							case "cancelled":
								cancel();
								break;
						}
					} catch (error) {
						fail(
							error instanceof Error
								? error
								: new Error("Transcription failed"),
						);
					}
				};
				worker.addEventListener("message", onMessage);
				worker.addEventListener("error", onError);
				this.cancelActive = cancel;
				signal?.addEventListener("abort", cancel, { once: true });
				try {
					if (this.initialized) startRecognition();
					else {
						onProgress?.({ status: "loading-model", progress: 0 });
						worker.postMessage({
							type: "init",
							modelId: model.huggingFaceId,
						} satisfies WorkerMessage);
					}
				} catch (error) {
					fail(
						error instanceof Error
							? error
							: new Error("Could not start transcription"),
					);
				}
			});
		} finally {
			this.busy = false;
		}
	}

	cancel() {
		this.cancelActive?.();
	}
	terminate() {
		if (this.cancelActive) this.cancelActive();
		else this.disposeWorker();
	}
	private disposeWorker() {
		this.worker?.terminate();
		this.worker = null;
		this.currentModelId = null;
		this.initialized = false;
	}
}

export const transcriptionService = new TranscriptionService();
