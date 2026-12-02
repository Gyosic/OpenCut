import { AgentToolError } from "@/agent/errors";
import type { EditorCore } from "@/core";
import { buildAudioFileInsertCommand } from "@/media/audio-insert";
import type { TimelineTrack } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { requestSpeech, TtsClientError, wavDuration } from "./client";
import { MAX_TTS_TEXT, type TtsProviderId, type TtsRequest } from "./types";

export interface NarrationJob {
	id: string;
	projectId: string;
	sceneId: string;
	status: "running" | "complete" | "cancelled" | "failed";
	text: string;
	start: number;
	provider?: string;
	clip?: { id: string; trackId: string; start: number; end: number };
	error?: { code: string; message: string };
}

type Speak = (args: {
	request: TtsRequest;
	signal: AbortSignal;
}) => Promise<{ bytes: Uint8Array; provider: string }>;

const findClip = (tracks: TimelineTrack[], clipId: string) => {
	for (const track of tracks) {
		const element = track.elements.find((candidate) => candidate.id === clipId);
		if (element) return { track, element };
	}
	return null;
};

/**
 * Narration as a job (T4.7, D-034): the local server turns text into WAV
 * with the configured engine, then the file and an audio clip at `start`
 * go in as ONE Command. Shared by the narration panel and the agent tools.
 */
export class NarrationJobs {
	private entries = new Map<
		string,
		{ job: NarrationJob; controller: AbortController; promise: Promise<void> }
	>();
	private listeners = new Set<() => void>();
	private snapshot: NarrationJob[] = [];
	private counter = 0;

	constructor(
		private readonly options: { editor: EditorCore; speak?: Speak },
	) {}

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
			.map(({ job }) => structuredClone(job));
		for (const listener of this.listeners) listener();
	}

	private inScope(job: NarrationJob) {
		const { editor } = this.options;
		return (
			editor.project.getActiveOrNull()?.metadata.id === job.projectId &&
			editor.scenes.getActiveSceneOrNull()?.id === job.sceneId
		);
	}

	start({
		text,
		start,
		provider,
		voice,
		speed,
		trackId,
		volumeDb,
	}: {
		text: string;
		start: MediaTime;
		provider?: TtsProviderId;
		voice?: string;
		speed?: number;
		trackId?: string;
		volumeDb?: number;
	}): NarrationJob {
		const { editor } = this.options;
		const project = editor.project.getActiveOrNull();
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!project || !scene)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "Open a project first",
			});
		const clean = text.trim();
		if (!clean || clean.length > MAX_TTS_TEXT)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message: `Text must be 1–${MAX_TTS_TEXT} characters`,
			});
		if (trackId) {
			const tracks = scene.tracks;
			const track = [...tracks.overlay, tracks.main, ...tracks.audio].find(
				(candidate) => candidate.id === trackId,
			);
			if (!track)
				throw new AgentToolError({
					code: "NOT_FOUND",
					message: `Track ${trackId} not found`,
				});
			if (track.type !== "audio")
				throw new AgentToolError({
					code: "CONFLICT",
					message: `Track "${trackId}" is a ${track.type} track, not an audio track`,
				});
		}
		while (this.entries.size >= 20) {
			const oldest = this.entries.keys().next().value;
			if (!oldest) break;
			this.entries.delete(oldest);
		}
		const job: NarrationJob = {
			id: crypto.randomUUID(),
			projectId: project.metadata.id,
			sceneId: scene.id,
			status: "running",
			text: clean,
			start: start / TICKS_PER_SECOND,
		};
		const controller = new AbortController();
		const promise = this.run({
			job,
			request: { text: clean, provider, voice, speed },
			start,
			trackId,
			volumeDb,
			signal: controller.signal,
		})
			.catch((error) => {
				const cancelled = controller.signal.aborted;
				job.status = cancelled ? "cancelled" : "failed";
				job.error = {
					code: cancelled
						? "CANCELLED"
						: error instanceof AgentToolError || error instanceof TtsClientError
							? error.code
							: "INTERNAL",
					message: cancelled
						? "Narration cancelled"
						: error instanceof Error
							? error.message
							: "Narration failed",
				};
			})
			.finally(() => this.notify());
		this.entries.set(job.id, { job, controller, promise });
		this.notify();
		return structuredClone(job);
	}

	private async run({
		job,
		request,
		start,
		trackId,
		volumeDb,
		signal,
	}: {
		job: NarrationJob;
		request: TtsRequest;
		start: MediaTime;
		trackId?: string;
		volumeDb?: number;
		signal: AbortSignal;
	}) {
		const { editor } = this.options;
		const speak = this.options.speak ?? requestSpeech;
		const { bytes, provider } = await speak({ request, signal });
		job.provider = provider;
		if (signal.aborted || !this.inScope(job))
			throw new AgentToolError({
				code: "CANCELLED",
				message: "Narration cancelled",
			});
		const duration = wavDuration({ bytes });
		if (!duration || duration < 0.05)
			throw new TtsClientError(
				"PROVIDER_FAILED",
				"The speech engine returned no audio",
			);
		if (trackId) {
			const tracks = editor.scenes.getActiveScene().tracks;
			const track = [...tracks.overlay, tracks.main, ...tracks.audio].find(
				(candidate) => candidate.id === trackId,
			);
			const end = start + duration * TICKS_PER_SECOND;
			const overlap = track?.elements.find(
				(element) =>
					start < element.startTime + element.duration &&
					element.startTime < end,
			);
			if (!track || overlap)
				throw new AgentToolError({
					code: "CONFLICT",
					message: overlap
						? `The narration would overlap "${overlap.name}" (${overlap.id}) on that track`
						: `Track ${trackId} no longer exists`,
				});
		}
		this.counter += 1;
		const words = job.text.replace(/\s+/g, " ").slice(0, 32);
		const file = new File(
			[bytes as BlobPart],
			`Narration ${this.counter}.wav`,
			{
				type: "audio/wav",
			},
		);
		const built = buildAudioFileInsertCommand({
			editor,
			file,
			duration,
			clipName: `Narration: ${words}${job.text.length > 32 ? "…" : ""}`,
			start,
			trackId,
			volumeDb,
		});
		if (!built)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "Open a project first",
			});
		editor.command.execute({ command: built.command });
		const tracks = editor.scenes.getActiveScene().tracks;
		const placed = findClip(
			[...tracks.overlay, tracks.main, ...tracks.audio],
			built.insert.getElementId(),
		);
		if (!placed)
			throw new AgentToolError({
				code: "CONFLICT",
				message: "The narration could not be placed on the timeline",
			});
		const clipStart = placed.element.startTime / TICKS_PER_SECOND;
		job.clip = {
			id: placed.element.id,
			trackId: placed.track.id,
			start: Math.round(clipStart * 1000) / 1000,
			end:
				Math.round(
					(clipStart + placed.element.duration / TICKS_PER_SECOND) * 1000,
				) / 1000,
		};
		job.status = "complete";
	}

	get({ jobId }: { jobId: string }): NarrationJob {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Narration job not found in this project and scene",
			});
		return structuredClone(entry.job);
	}

	async wait({ jobId }: { jobId: string }): Promise<NarrationJob> {
		this.get({ jobId });
		await this.entries.get(jobId)?.promise;
		return this.get({ jobId });
	}

	cancel({ jobId }: { jobId: string }) {
		this.get({ jobId });
		this.entries.get(jobId)?.controller.abort();
	}

	cancelAll() {
		for (const { job, controller } of this.entries.values())
			if (job.status === "running") controller.abort();
	}
}

const managers = new WeakMap<EditorCore, NarrationJobs>();
export function narrationJobs({
	editor,
}: {
	editor: EditorCore;
}): NarrationJobs {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new NarrationJobs({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
