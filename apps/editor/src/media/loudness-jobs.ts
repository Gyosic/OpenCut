import type { EditorCore } from "@/core";
import { AgentToolError } from "@/agent/errors";
import { UpdateElementsCommand } from "@/commands/timeline/element/update-elements";
import { getSourceSpanAtClipTime } from "@/retime/split";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import { doesElementHaveEnabledAudio } from "@/timeline/audio-separation";
import { hasAnimatedVolume } from "@/timeline/audio-state";
import { TICKS_PER_SECOND } from "@/wasm";
import { type DecodedChannels, decodeSourceChannels } from "./audio";
import {
	DEFAULT_PEAK_CEILING_DB,
	measureLoudness,
	normalizationGain,
} from "./loudness";
import type { MediaAsset } from "./types";

export const MAX_NORMALIZE_CLIPS = 50;

export interface LoudnessClipResult {
	clipId: string;
	trackId: string;
	name: string;
	volumeBefore: number;
	measuredLufs?: number | null;
	samplePeakDb?: number;
	volumeAfter?: number;
	limitedBy?: "peak" | "range" | null;
	/** Set when the clip could not be measured (silence or too short). */
	skipped?: "NO_LOUDNESS";
}

export interface LoudnessJob {
	id: string;
	projectId: string;
	sceneId: string;
	baseRevision: number;
	targetLufs: number;
	peakCeilingDb: number;
	status: "running" | "complete" | "cancelled" | "failed";
	progress: { done: number; total: number };
	clips: LoudnessClipResult[];
	/** Whether the normalization changed any clip volume. */
	changed?: boolean;
	error?: { code: string; message: string };
}

type Decode = (args: {
	asset: MediaAsset;
	signal: AbortSignal;
}) => Promise<DecodedChannels>;

type Target = {
	trackId: string;
	element: Extract<TimelineElement, { type: "audio" | "video" }>;
	asset: MediaAsset;
};

function findClip({
	tracks,
	clipId,
}: {
	tracks: TimelineTrack[];
	clipId: string;
}): { track: TimelineTrack; element: TimelineElement } | null {
	for (const track of tracks) {
		const element = track.elements.find((candidate) => candidate.id === clipId);
		if (element) return { track, element: element as TimelineElement };
	}
	return null;
}

/**
 * Loudness normalization as a job (T3.7, D-027): decode each clip's source
 * locally, measure the trimmed region (BS.1770), then set every clip's volume
 * in ONE Command, only if project, scene and revision are unchanged. Shared by
 * the properties panel and the agent tools.
 */
export class LoudnessJobs {
	private entries = new Map<
		string,
		{ job: LoudnessJob; controller: AbortController; promise: Promise<void> }
	>();
	private listeners = new Set<() => void>();
	private snapshot: LoudnessJob[] = [];

	constructor(
		private readonly options: {
			editor: EditorCore;
			decode?: Decode;
			timeoutMs?: number;
		},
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

	private inScope(job: LoudnessJob) {
		const { editor } = this.options;
		return (
			editor.project.getActiveOrNull()?.metadata.id === job.projectId &&
			editor.scenes.getActiveSceneOrNull()?.id === job.sceneId
		);
	}

	private resolveTargets({ clipIds }: { clipIds: string[] }): Target[] {
		const { editor } = this.options;
		const sceneTracks = editor.scenes.getActiveScene().tracks;
		const tracks: TimelineTrack[] = [
			...sceneTracks.overlay,
			sceneTracks.main,
			...sceneTracks.audio,
		];
		const assets = editor.media.getAssets();
		return [...new Set(clipIds)].map((clipId) => {
			const found = findClip({ tracks, clipId });
			if (!found)
				throw new AgentToolError({
					code: "NOT_FOUND",
					message: `Clip ${clipId} not found`,
				});
			const { track, element } = found;
			if (element.type !== "audio" && element.type !== "video")
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip ${clipId} has no audio`,
				});
			if (element.type === "audio" && element.sourceType !== "upload")
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip ${clipId} is library audio; only imported media can be measured`,
				});
			const asset = assets.find(
				(candidate) => candidate.id === element.mediaId,
			);
			if (
				!asset ||
				asset.type === "image" ||
				!doesElementHaveEnabledAudio({ element, mediaAsset: asset })
			)
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip ${clipId} has no audible source audio`,
				});
			if (hasAnimatedVolume({ element }))
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip ${clipId} has volume keyframes; remove them before normalizing`,
				});
			return { trackId: track.id, element, asset };
		});
	}

	start({
		clipIds,
		targetLufs,
		peakCeilingDb = DEFAULT_PEAK_CEILING_DB,
		signal,
	}: {
		clipIds: string[];
		targetLufs: number;
		peakCeilingDb?: number;
		signal?: AbortSignal;
	}): LoudnessJob {
		const { editor } = this.options;
		const project = editor.project.getActiveOrNull();
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!project || !scene)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "Open a project first",
			});
		if (clipIds.length === 0 || clipIds.length > MAX_NORMALIZE_CLIPS)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message: `Give 1–${MAX_NORMALIZE_CLIPS} clips`,
			});
		if ([...this.entries.values()].some(({ job }) => job.status === "running"))
			throw new AgentToolError({
				code: "CONFLICT",
				message: "A loudness job is already running. Wait or cancel it first.",
			});
		const targets = this.resolveTargets({ clipIds });

		while (this.entries.size >= 10) {
			const oldest = this.entries.keys().next().value;
			if (!oldest) break;
			this.entries.delete(oldest);
		}
		const job: LoudnessJob = {
			id: crypto.randomUUID(),
			projectId: project.metadata.id,
			sceneId: scene.id,
			baseRevision: editor.command.getRevision(),
			targetLufs,
			peakCeilingDb,
			status: "running",
			progress: { done: 0, total: targets.length },
			clips: targets.map(({ trackId, element }) => ({
				clipId: element.id,
				trackId,
				name: element.name,
				volumeBefore: element.volume ?? 0,
			})),
		};
		const controller = new AbortController();
		const cancel = () => controller.abort();
		signal?.addEventListener("abort", cancel, { once: true });
		const timeout = setTimeout(cancel, this.options.timeoutMs ?? 10 * 60_000);

		const promise = this.run({ job, targets, signal: controller.signal })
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
						? "Loudness normalization cancelled"
						: error instanceof Error
							? error.message
							: "Loudness normalization failed",
				};
			})
			.finally(() => {
				clearTimeout(timeout);
				signal?.removeEventListener("abort", cancel);
				this.notify();
			});
		this.entries.set(job.id, { job, controller, promise });
		this.notify();
		return structuredClone(job);
	}

	private async run({
		job,
		targets,
		signal,
	}: {
		job: LoudnessJob;
		targets: Target[];
		signal: AbortSignal;
	}) {
		const { editor } = this.options;
		const decode: Decode =
			this.options.decode ?? (({ asset }) => decodeSourceChannels({ asset }));
		const decoded = new Map<string, Promise<DecodedChannels>>();
		const checkCancelled = () => {
			if (signal.aborted || !this.inScope(job))
				throw new AgentToolError({
					code: "CANCELLED",
					message: "Loudness normalization cancelled",
				});
		};

		for (const [index, { element, asset }] of targets.entries()) {
			checkCancelled();
			let source = decoded.get(asset.id);
			if (!source) {
				source = decode({ asset, signal });
				decoded.set(asset.id, source);
			}
			const { channels, sampleRate } = await source;
			checkCancelled();
			const startSeconds = element.trimStart / TICKS_PER_SECOND;
			const spanSeconds =
				getSourceSpanAtClipTime({
					clipTime: element.duration,
					retime: element.retime,
				}) / TICKS_PER_SECOND;
			const from = Math.max(0, Math.floor(startSeconds * sampleRate));
			const to = Math.min(
				channels[0]?.length ?? 0,
				Math.ceil((startSeconds + spanSeconds) * sampleRate),
			);
			const measurement = measureLoudness({
				channels: channels.map((channel) => channel.subarray(from, to)),
				sampleRate,
			});
			const gain = normalizationGain({
				measurement,
				targetLufs: job.targetLufs,
				peakCeilingDb: job.peakCeilingDb,
				minDb: VOLUME_DB_MIN,
				maxDb: VOLUME_DB_MAX,
			});
			const clip = job.clips[index];
			clip.measuredLufs =
				measurement.integratedLufs === null
					? null
					: Math.round(measurement.integratedLufs * 10) / 10;
			clip.samplePeakDb = Number.isFinite(measurement.samplePeakDb)
				? Math.round(measurement.samplePeakDb * 10) / 10
				: undefined;
			if (gain) {
				clip.volumeAfter = gain.volumeDb;
				clip.limitedBy = gain.limitedBy;
			} else {
				clip.skipped = "NO_LOUDNESS";
			}
			job.progress = { done: index + 1, total: targets.length };
			this.notify();
			// Let the UI paint between long measurements.
			await new Promise((resolve) => setTimeout(resolve, 0));
		}

		checkCancelled();
		const updates = job.clips.filter(
			(clip) =>
				clip.volumeAfter !== undefined &&
				Math.abs(clip.volumeAfter - clip.volumeBefore) >= 0.05,
		);
		if (job.clips.every((clip) => clip.skipped))
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "No clip had measurable sound (silent or shorter than 0.4 s)",
			});
		if (editor.command.getRevision() !== job.baseRevision)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message:
					"The timeline changed while measuring. Normalize again on the current edit.",
			});
		if (updates.length > 0) {
			editor.command.execute({
				command: new UpdateElementsCommand({
					updates: updates.map((clip) => ({
						trackId: clip.trackId,
						elementId: clip.clipId,
						patch: { volume: clip.volumeAfter },
					})),
				}),
			});
		}
		job.changed = updates.length > 0;
		job.status = "complete";
	}

	get({ jobId }: { jobId: string }): LoudnessJob {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Loudness job not found in this project and scene",
			});
		return structuredClone(entry.job);
	}

	async wait({ jobId }: { jobId: string }): Promise<LoudnessJob> {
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

const managers = new WeakMap<EditorCore, LoudnessJobs>();
export function loudnessJobs({ editor }: { editor: EditorCore }): LoudnessJobs {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new LoudnessJobs({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
