import type { EditorCore } from "@/core";
import { AgentToolError } from "@/agent/errors";
import { UpdateElementsCommand } from "@/commands/timeline/element/update-elements";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { hasAnimatedVolume } from "@/timeline/audio-state";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND } from "@/wasm";
import { decodeAudioToFloat32 } from "./audio";
import {
	DUCKING_DEFAULTS,
	detectSoundRanges,
	duckingPoints,
	mergeRanges,
	type TimeRange,
	withVolumeKeys,
} from "./ducking";
import { extractTimelineAudio } from "./mediabunny";

export const MAX_DUCK_CLIPS = 20;

/** Settle as soon as `signal` aborts, even if `promise` never does. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const abort = () =>
			reject(new DOMException("Ducking cancelled", "AbortError"));
		if (signal.aborted) return abort();
		signal.addEventListener("abort", abort, { once: true });
		promise
			.then(resolve, reject)
			.finally(() => signal.removeEventListener("abort", abort));
	});
}
const ANALYSIS_SAMPLE_RATE = 16000;

export interface DuckingClipResult {
	clipId: string;
	trackId: string;
	name: string;
	/** Volume keys written; 0 when the clip never plays under speech. */
	keyframes: number;
	duckedSeconds: number;
}

export interface DuckingJob {
	id: string;
	projectId: string;
	sceneId: string;
	baseRevision: number;
	settings: {
		duckDb: number;
		attack: number;
		release: number;
		thresholdDb: number;
	};
	status: "running" | "complete" | "cancelled" | "failed";
	speech: { ranges: TimeRange[]; seconds: number };
	clips: DuckingClipResult[];
	changed?: boolean;
	error?: { code: string; message: string };
}

type Music = {
	trackId: string;
	element: Extract<TimelineElement, { type: "audio" | "video" }>;
};

function allTracks(tracks: SceneTracks): TimelineTrack[] {
	return [...tracks.overlay, tracks.main, ...tracks.audio];
}

/** Timeline without the given clips, for a mixdown of "everything else". */
export function withoutClips({
	tracks,
	clipIds,
}: {
	tracks: SceneTracks;
	clipIds: Set<string>;
}): SceneTracks {
	const strip = <T extends TimelineTrack>(track: T): T =>
		({
			...track,
			elements: track.elements.filter((element) => !clipIds.has(element.id)),
		}) as T;
	return {
		overlay: tracks.overlay.map(strip),
		main: strip(tracks.main),
		audio: tracks.audio.map(strip),
	};
}

/**
 * Ducking as a job (T4.5, D-032): mix down everything except the music
 * clips, find where there is sound (speech) locally, then write a volume
 * envelope on each music clip in ONE Command, only if the timeline did not
 * change meanwhile. Shared by the audio tab and the agent tools.
 */
export class DuckingJobs {
	private entries = new Map<
		string,
		{ job: DuckingJob; controller: AbortController; promise: Promise<void> }
	>();
	private listeners = new Set<() => void>();
	private snapshot: DuckingJob[] = [];

	constructor(
		private readonly options: {
			editor: EditorCore;
			extractAudio?: typeof extractTimelineAudio;
			decode?: typeof decodeAudioToFloat32;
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

	private inScope(job: DuckingJob) {
		const { editor } = this.options;
		return (
			editor.project.getActiveOrNull()?.metadata.id === job.projectId &&
			editor.scenes.getActiveSceneOrNull()?.id === job.sceneId
		);
	}

	private resolveMusic({
		clipIds,
		replaceKeyframes,
	}: {
		clipIds: string[];
		replaceKeyframes: boolean;
	}): Music[] {
		const tracks = allTracks(
			this.options.editor.scenes.getActiveScene().tracks,
		);
		return [...new Set(clipIds)].map((clipId) => {
			for (const track of tracks) {
				const element = track.elements.find(
					(candidate) => candidate.id === clipId,
				);
				if (!element) continue;
				if (element.type !== "audio" && element.type !== "video")
					throw new AgentToolError({
						code: "UNSUPPORTED",
						message: `Clip ${clipId} has no audio to duck`,
					});
				if (!replaceKeyframes && hasAnimatedVolume({ element }))
					throw new AgentToolError({
						code: "CONFLICT",
						message: `Clip ${clipId} already has volume keyframes; pass replaceKeyframes to overwrite them`,
					});
				return { trackId: track.id, element };
			}
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: `Clip ${clipId} not found`,
			});
		});
	}

	start({
		clipIds,
		duckDb = DUCKING_DEFAULTS.duckDb,
		attack = DUCKING_DEFAULTS.attack,
		release = DUCKING_DEFAULTS.release,
		thresholdDb = DUCKING_DEFAULTS.thresholdDb,
		replaceKeyframes = false,
	}: {
		clipIds: string[];
		duckDb?: number;
		attack?: number;
		release?: number;
		thresholdDb?: number;
		replaceKeyframes?: boolean;
	}): DuckingJob {
		const { editor } = this.options;
		const project = editor.project.getActiveOrNull();
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!project || !scene)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "Open a project first",
			});
		if (clipIds.length === 0 || clipIds.length > MAX_DUCK_CLIPS)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message: `Give 1–${MAX_DUCK_CLIPS} music clips`,
			});
		if (
			!(duckDb < 0 && duckDb >= -40) ||
			!(attack >= 0 && attack <= 3) ||
			!(release >= 0 && release <= 5) ||
			!(thresholdDb >= -70 && thresholdDb <= -10)
		)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message:
					"duckDb must be -40–-0.1, attack 0–3 s, release 0–5 s, thresholdDb -70–-10",
			});
		if ([...this.entries.values()].some(({ job }) => job.status === "running"))
			throw new AgentToolError({
				code: "CONFLICT",
				message: "A ducking job is already running. Wait or cancel it first.",
			});
		const music = this.resolveMusic({ clipIds, replaceKeyframes });
		while (this.entries.size >= 10) {
			const oldest = this.entries.keys().next().value;
			if (!oldest) break;
			this.entries.delete(oldest);
		}
		const job: DuckingJob = {
			id: crypto.randomUUID(),
			projectId: project.metadata.id,
			sceneId: scene.id,
			baseRevision: editor.command.getRevision(),
			settings: { duckDb, attack, release, thresholdDb },
			status: "running",
			speech: { ranges: [], seconds: 0 },
			clips: music.map(({ trackId, element }) => ({
				clipId: element.id,
				trackId,
				name: element.name,
				keyframes: 0,
				duckedSeconds: 0,
			})),
		};
		const controller = new AbortController();
		const promise = this.run({ job, music, signal: controller.signal })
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
						? "Ducking cancelled"
						: error instanceof Error
							? error.message
							: "Ducking failed",
				};
			})
			.finally(() => this.notify());
		this.entries.set(job.id, { job, controller, promise });
		this.notify();
		return structuredClone(job);
	}

	private async run({
		job,
		music,
		signal,
	}: {
		job: DuckingJob;
		music: Music[];
		signal: AbortSignal;
	}) {
		const { editor } = this.options;
		const extract = this.options.extractAudio ?? extractTimelineAudio;
		const decode = this.options.decode ?? decodeAudioToFloat32;
		const check = () => {
			if (signal.aborted || !this.inScope(job))
				throw new AgentToolError({
					code: "CANCELLED",
					message: "Ducking cancelled",
				});
		};
		const blob = await abortable(
			extract({
				tracks: withoutClips({
					tracks: structuredClone(editor.scenes.getActiveScene().tracks),
					clipIds: new Set(music.map(({ element }) => element.id)),
				}),
				mediaAssets: [...editor.media.getAssets()],
				totalDuration: editor.timeline.getTotalDuration(),
			}),
			signal,
		);
		check();
		const { samples, sampleRate } = await abortable(
			decode({ audioBlob: blob, sampleRate: ANALYSIS_SAMPLE_RATE }),
			signal,
		);
		check();
		const { attack, release, duckDb, thresholdDb } = job.settings;
		const speech = mergeRanges({
			ranges: detectSoundRanges({ samples, sampleRate, thresholdDb }),
			gap: attack + release,
		});
		job.speech = {
			ranges: speech.slice(0, 100).map((range) => ({
				start: Math.round(range.start * 100) / 100,
				end: Math.round(range.end * 100) / 100,
			})),
			seconds:
				Math.round(
					speech.reduce((sum, range) => sum + range.end - range.start, 0) * 10,
				) / 10,
		};
		if (speech.length === 0)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message:
					"No speech or other sound was found outside the music clips, so there is nothing to duck under",
			});
		const updates = music.flatMap(({ trackId, element }, index) => {
			const clipStart = element.startTime / TICKS_PER_SECOND;
			const clipDuration = element.duration / TICKS_PER_SECOND;
			const points = duckingPoints({
				speech,
				clipStart,
				clipDuration,
				baseDb: element.volume ?? 0,
				duckDb,
				attack,
				release,
			});
			const result = job.clips[index];
			result.keyframes = points.length;
			result.duckedSeconds =
				Math.round(
					speech.reduce(
						(sum, range) =>
							sum +
							Math.max(
								0,
								Math.min(range.end, clipStart + clipDuration) -
									Math.max(range.start, clipStart),
							),
						0,
					) * 10,
				) / 10;
			if (points.length === 0) return [];
			return [
				{
					trackId,
					elementId: element.id,
					patch: {
						animations: withVolumeKeys({
							animations: element.animations,
							points,
							makeId: generateUUID,
						}),
					} as Partial<TimelineElement>,
				},
			];
		});
		check();
		if (editor.command.getRevision() !== job.baseRevision)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message:
					"The timeline changed while analysing. Duck again on the current edit.",
			});
		if (updates.length > 0)
			editor.command.execute({
				command: new UpdateElementsCommand({ updates }),
			});
		job.changed = updates.length > 0;
		job.status = "complete";
	}

	get({ jobId }: { jobId: string }): DuckingJob {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Ducking job not found in this project and scene",
			});
		return structuredClone(entry.job);
	}

	async wait({ jobId }: { jobId: string }): Promise<DuckingJob> {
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

const managers = new WeakMap<EditorCore, DuckingJobs>();
export function duckingJobs({ editor }: { editor: EditorCore }): DuckingJobs {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new DuckingJobs({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
