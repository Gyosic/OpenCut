import type { EditorCore } from "@/core";
import { AgentToolError } from "@/agent/errors";
import { transcribeSource, type SourceTranscript } from "./source";
import { insertSourceCaptions } from "./source-mapping";
import type {
	TranscriptionLanguage,
	TranscriptionModelId,
	TranscriptionProgress,
} from "./types";

export interface TranscriptionJob {
	id: string;
	projectId: string;
	sceneId: string;
	baseRevision: number;
	mediaId: string;
	mediaName: string;
	status: "running" | "complete" | "cancelled" | "failed";
	mode: "transcript" | "captions";
	progress: TranscriptionProgress;
	cached?: boolean;
	wordCount?: number;
	trackId?: string | null;
	error?: { code: string; message: string };
}
type Entry = {
	job: TranscriptionJob;
	controller: AbortController;
	result?: SourceTranscript;
	promise: Promise<{ transcript: SourceTranscript; cached: boolean }>;
};

/** Immediate job handles keep long local inference outside MCP request timeouts. */
export class TranscriptionJobs {
	private entries = new Map<string, Entry>();
	private listeners = new Set<() => void>();
	private snapshot: TranscriptionJob[] = [];
	private unsubscribers: Array<() => void>;
	constructor(
		private readonly options: {
			editor: EditorCore;
			transcribe?: typeof transcribeSource;
			timeoutMs?: number;
		},
	) {
		const checkScope = () => {
			for (const entry of this.entries.values()) {
				if (entry.job.status === "running" && !this.inScope(entry.job))
					entry.controller.abort();
			}
			this.notify();
		};
		this.unsubscribers = [
			options.editor.project.subscribe(checkScope),
			options.editor.scenes.subscribe(checkScope),
		];
	}
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	getSnapshot = () => this.snapshot;
	private notify() {
		this.snapshot = [...this.entries.values()]
			.filter(({ job }) => this.inScope(job))
			.map(({ job }) => ({ ...job }));
		for (const listener of this.listeners) listener();
	}
	private inScope(job: TranscriptionJob) {
		return (
			this.options.editor.project.getActiveOrNull()?.metadata.id ===
				job.projectId &&
			this.options.editor.scenes.getActiveSceneOrNull()?.id === job.sceneId
		);
	}
	start({
		mediaId,
		modelId,
		language,
		mode = "transcript",
		force = false,
		signal,
		onProgress,
	}: {
		mediaId: string;
		modelId: TranscriptionModelId;
		language: TranscriptionLanguage;
		mode?: TranscriptionJob["mode"];
		force?: boolean;
		signal?: AbortSignal;
		onProgress?: (progress: TranscriptionProgress) => void;
	}): TranscriptionJob {
		const { editor } = this.options;
		const project = editor.project.getActiveOrNull();
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!project || !scene)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "Open a project first",
			});
		if (signal?.aborted)
			throw new AgentToolError({
				code: "CANCELLED",
				message: "Transcription cancelled",
			});
		if (
			[...this.entries.values()].some((entry) => entry.job.status === "running")
		)
			throw new AgentToolError({
				code: "CONFLICT",
				message:
					"A transcription job is already running. Wait or cancel it first.",
			});
		const asset = editor.media
			.getAssets()
			.find((asset) => asset.id === mediaId);
		if (!asset)
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Source media not found",
			});
		if (asset.type === "image" || asset.hasAudio === false)
			throw new AgentToolError({
				code: "UNSUPPORTED",
				message: "Source has no audio",
			});
		while (this.entries.size >= 10) {
			const oldest = this.entries.keys().next().value;
			if (oldest) this.entries.delete(oldest);
			else break;
		}
		const job: TranscriptionJob = {
			id: crypto.randomUUID(),
			projectId: project.metadata.id,
			sceneId: scene.id,
			baseRevision: editor.command.getRevision(),
			mediaId,
			mediaName: asset.name,
			mode,
			status: "running",
			progress: { status: "preparing-audio", progress: 0 },
		};
		const controller = new AbortController();
		const cancel = () => controller.abort();
		signal?.addEventListener("abort", cancel, { once: true });
		const timeout = setTimeout(cancel, this.options.timeoutMs ?? 30 * 60_000);
		const promise = Promise.resolve()
			.then(() =>
				(this.options.transcribe ?? transcribeSource)({
					projectId: job.projectId,
					asset,
					modelId,
					language,
					force,
					signal: controller.signal,
					onProgress: (progress) => {
						job.progress = progress;
						this.notify();
						onProgress?.(progress);
					},
				}),
			)
			.then((output) => {
				if (controller.signal.aborted || !this.inScope(job))
					throw new AgentToolError({
						code: "CANCELLED",
						message: "Transcription cancelled",
					});
				if (mode === "captions") {
					if (editor.command.getRevision() !== job.baseRevision)
						throw new AgentToolError({
							code: "STALE_REVISION",
							message:
								"The timeline changed during transcription. Start again to use the saved transcript with the current edit.",
						});
					job.trackId = insertSourceCaptions({
						editor,
						asset,
						transcript: output.transcript,
					});
					if (!job.trackId)
						throw new AgentToolError({
							code: "OUT_OF_RANGE",
							message:
								"No source words match audible clips on the current timeline",
						});
				}
				job.status = "complete";
				job.cached = output.cached;
				job.wordCount = output.transcript.words.length;
				const entry = this.entries.get(job.id);
				if (entry) entry.result = output.transcript;
				return output;
			})
			.catch((error) => {
				const cancelled = controller.signal.aborted;
				job.status = cancelled ? "cancelled" : "failed";
				job.error = {
					code: cancelled
						? "CANCELLED"
						: error instanceof AgentToolError
							? error.code
							: "INTERNAL",
					message: cancelled
						? "Transcription cancelled"
						: error instanceof Error
							? error.message
							: "Transcription failed",
				};
				throw new AgentToolError({
					code: cancelled
						? "CANCELLED"
						: error instanceof AgentToolError
							? error.code
							: "INTERNAL",
					message: job.error.message,
				});
			})
			.finally(() => {
				clearTimeout(timeout);
				signal?.removeEventListener("abort", cancel);
				this.notify();
			});
		this.entries.set(job.id, { job, controller, promise });
		// A remote client may poll instead of awaiting; retain rejection for wait().
		void promise.catch(() => {});
		this.notify();
		return { ...job };
	}
	get({ jobId }: { jobId: string }): TranscriptionJob {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Transcription job not found in this project and scene",
			});
		return { ...entry.job };
	}
	wait({ jobId }: { jobId: string }) {
		this.get({ jobId });
		const entry = this.entries.get(jobId);
		if (!entry)
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Transcription job not found",
			});
		return entry.promise;
	}
	transcript({ jobId }: { jobId: string }): SourceTranscript {
		const job = this.get({ jobId });
		const result = this.entries.get(jobId)?.result;
		if (job.status !== "complete" || !result)
			throw new AgentToolError({
				code: "CONFLICT",
				message:
					"The job has no completed transcript. Check get_transcription_job first.",
			});
		return result;
	}
	cancel({ jobId }: { jobId: string }) {
		this.get({ jobId });
		this.entries.get(jobId)?.controller.abort();
	}
	cancelAll() {
		for (const entry of this.entries.values())
			if (entry.job.status === "running") entry.controller.abort();
	}
	dispose() {
		this.cancelAll();
		for (const unsubscribe of this.unsubscribers) unsubscribe();
	}
}

const managers = new WeakMap<EditorCore, TranscriptionJobs>();
export function transcriptionJobs({
	editor,
}: {
	editor: EditorCore;
}): TranscriptionJobs {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new TranscriptionJobs({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
