import { AgentToolError } from "@/agent/errors";
import { UpdateElementsCommand } from "@/commands/timeline/element/update-elements";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { getSourceSpanAtClipTime } from "@/retime/split";
import { type DetectFrame, visionService } from "@/services/vision/service";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { type SampleFrames, sampleFrames } from "./frames";
import { trackedMosaicPatch } from "./tracked-mosaic";
import { buildTracks } from "./tracker";
import type { DetectorKind, FrameDetections, Track } from "./types";

export const MAX_TRACKING_FRAMES = 600;

type VisualClip = Extract<TimelineElement, { type: "video" | "image" }>;

export interface TrackSummary {
	id: number;
	label: string;
	score: number;
	/** Clip-local seconds where it is first and last seen. */
	start: number;
	end: number;
	samples: number;
	/** Box (fractions of the frame) at the first sighting. */
	firstBox: { x: number; y: number; width: number; height: number };
}

export interface TrackingJob {
	id: string;
	projectId: string;
	sceneId: string;
	clipId: string;
	trackId: string;
	kind: DetectorKind;
	status: "running" | "complete" | "cancelled" | "failed";
	progress: { done: number; total: number };
	tracks: TrackSummary[];
	/** Set when the job also applied a mosaic. */
	applied?: { effectIds: string[] };
	error?: { code: string; message: string };
}

interface Entry {
	job: TrackingJob;
	controller: AbortController;
	promise: Promise<void>;
	tracks: Track[];
	/** Clip timing when analysed; tracks only fit while this is unchanged. */
	fingerprint: string;
}

const round = (value: number, digits = 3) =>
	Math.round(value * 10 ** digits) / 10 ** digits;

function findClip(tracks: TimelineTrack[], clipId: string) {
	for (const track of tracks) {
		const element = track.elements.find((candidate) => candidate.id === clipId);
		if (element) return { track, element };
	}
	return null;
}

const fingerprint = (element: VisualClip) =>
	JSON.stringify([
		element.duration,
		element.type === "video" ? element.trimStart : 0,
		element.type === "video" ? (element.retime ?? null) : null,
		element.type === "video" || element.type === "image"
			? element.mediaId
			: null,
	]);

/**
 * Face/object tracking as a job (T4.8, D-035): sample the clip's frames,
 * detect on this device, link detections into tracks, and optionally put a
 * tracked mosaic on the clip in ONE Command. Shared by the clip panel and
 * the agent tools.
 */
export class TrackingJobs {
	private entries = new Map<string, Entry>();
	private listeners = new Set<() => void>();
	private snapshot: TrackingJob[] = [];

	constructor(
		private readonly options: {
			editor: EditorCore;
			detect?: DetectFrame;
			frames?: SampleFrames;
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

	private inScope(job: TrackingJob) {
		const { editor } = this.options;
		return (
			editor.project.getActiveOrNull()?.metadata.id === job.projectId &&
			editor.scenes.getActiveSceneOrNull()?.id === job.sceneId
		);
	}

	private allTracks(): TimelineTrack[] {
		const tracks = this.options.editor.scenes.getActiveScene().tracks;
		return [...tracks.overlay, tracks.main, ...tracks.audio];
	}

	private requireClip(clipId: string): {
		track: TimelineTrack;
		element: VisualClip;
		asset: MediaAsset;
	} {
		const found = findClip(this.allTracks(), clipId);
		if (!found)
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: `Clip ${clipId} not found`,
			});
		const { track, element } = found;
		if (element.type !== "video" && element.type !== "image")
			throw new AgentToolError({
				code: "UNSUPPORTED",
				message: `Clip ${clipId} is a ${element.type} clip; tracking needs a video or image clip`,
			});
		const asset = this.options.editor.media
			.getAssets()
			.find((candidate) => candidate.id === element.mediaId);
		if (!asset || asset.type === "audio")
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: `The media of clip ${clipId} is missing`,
			});
		return { track, element, asset };
	}

	start({
		clipId,
		kind,
		fps = 5,
		minScore,
		labels,
		apply = null,
		blockSize = 24,
		shape = "ellipse",
		padding = 0.2,
	}: {
		clipId: string;
		kind: DetectorKind;
		fps?: number;
		minScore?: number;
		labels?: string[];
		apply?: "mosaic" | null;
		blockSize?: number;
		shape?: "ellipse" | "rectangle";
		padding?: number;
	}): TrackingJob {
		const { editor } = this.options;
		const project = editor.project.getActiveOrNull();
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!project || !scene)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "Open a project first",
			});
		if (!(fps > 0 && fps <= 30))
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message: "fps must be 0–30",
			});
		if ([...this.entries.values()].some(({ job }) => job.status === "running"))
			throw new AgentToolError({
				code: "CONFLICT",
				message: "A tracking job is already running. Wait or cancel it first.",
			});
		const { track, element, asset } = this.requireClip(clipId);
		const duration = element.duration / TICKS_PER_SECOND;
		const step = Math.max(1 / fps, duration / MAX_TRACKING_FRAMES);
		const times: number[] = [];
		if (asset.type === "image") times.push(0);
		else
			for (let time = 0; time < duration - 1e-6; time += step)
				times.push(round(time));
		while (this.entries.size >= 10) {
			const oldest = this.entries.keys().next().value;
			if (!oldest) break;
			this.entries.delete(oldest);
		}
		const job: TrackingJob = {
			id: crypto.randomUUID(),
			projectId: project.metadata.id,
			sceneId: scene.id,
			clipId,
			trackId: track.id,
			kind,
			status: "running",
			progress: { done: 0, total: times.length },
			tracks: [],
		};
		const controller = new AbortController();
		const entry: Entry = {
			job,
			controller,
			tracks: [],
			fingerprint: fingerprint(element),
			promise: Promise.resolve(),
		};
		entry.promise = this.run({
			entry,
			element,
			asset,
			times,
			minScore: minScore ?? (kind === "face" ? 0.6 : 0.5),
			labels: labels?.length
				? new Set(labels.map((label) => label.toLowerCase()))
				: null,
			apply,
			mosaic: { blockSize, shape, padding },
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
						? "Tracking cancelled"
						: error instanceof Error
							? error.message
							: "Tracking failed",
				};
			})
			.finally(() => this.notify());
		this.entries.set(job.id, entry);
		this.notify();
		return structuredClone(job);
	}

	private async run({
		entry,
		element,
		asset,
		times,
		minScore,
		labels,
		apply,
		mosaic,
	}: {
		entry: Entry;
		element: VisualClip;
		asset: MediaAsset;
		times: number[];
		minScore: number;
		labels: Set<string> | null;
		apply: "mosaic" | null;
		mosaic: {
			blockSize: number;
			shape: "ellipse" | "rectangle";
			padding: number;
		};
	}) {
		const { job, controller } = entry;
		const signal = controller.signal;
		const detect = this.options.detect ?? visionService().detect;
		const frames = this.options.frames ?? sampleFrames;
		const sourceTimes = times.map((time) =>
			element.type === "video"
				? (element.trimStart +
						getSourceSpanAtClipTime({
							clipTime: Math.round(time * TICKS_PER_SECOND) as MediaTime,
							retime: element.retime,
						})) /
					TICKS_PER_SECOND
				: 0,
		);
		const results: FrameDetections[] = [];
		for await (const frame of frames({ asset, times: sourceTimes, signal })) {
			if (signal.aborted || !this.inScope(job))
				throw new AgentToolError({
					code: "CANCELLED",
					message: "Tracking cancelled",
				});
			const detections = (
				await detect({ kind: job.kind, frame, minScore, signal })
			).filter(
				(detection) => !labels || labels.has(detection.label.toLowerCase()),
			);
			results.push({ time: times[frame.index], detections });
			job.progress = { done: results.length, total: times.length };
			this.notify();
		}
		const duration = element.duration / TICKS_PER_SECOND;
		// A still image has one frame: each detection holds for the whole clip.
		const tracks =
			asset.type === "image"
				? buildTracks({
						frames: [results[0] ?? { time: 0, detections: [] }].flatMap(
							(frame) => [
								frame,
								{ ...frame, time: round(Math.max(0, duration - 1 / 30)) },
							],
						),
						minSamples: 2,
						maxGap: duration + 1,
					})
				: buildTracks({
						frames: results,
						maxGap: Math.max(1, 3 / Math.max(1, times.length / duration)),
					});
		entry.tracks = tracks;
		job.tracks = tracks.map((track) => ({
			id: track.id,
			label: track.label,
			score: round(track.score, 2),
			start: round(track.samples[0].time, 2),
			end: round(track.samples[track.samples.length - 1].time, 2),
			samples: track.samples.length,
			firstBox: {
				x: round(track.samples[0].x),
				y: round(track.samples[0].y),
				width: round(track.samples[0].width),
				height: round(track.samples[0].height),
			},
		}));
		if (apply === "mosaic" && tracks.length > 0) {
			job.applied = this.applyMosaic({
				jobId: job.id,
				...mosaic,
				skipStatus: true,
			});
		}
		job.status = "complete";
	}

	/**
	 * Put a tracked mosaic for the chosen tracks (all when omitted) on the
	 * analysed clip, as one Command. The clip's timing must be unchanged.
	 */
	applyMosaic({
		jobId,
		trackIds,
		blockSize = 24,
		shape = "ellipse",
		padding = 0.2,
		skipStatus = false,
		execute = (command) => this.options.editor.command.execute({ command }),
	}: {
		jobId: string;
		/** How to run the command; agent tools pass their transaction. */
		execute?: (command: UpdateElementsCommand) => void;
		trackIds?: number[];
		blockSize?: number;
		shape?: "ellipse" | "rectangle";
		padding?: number;
		skipStatus?: boolean;
	}): { effectIds: string[] } {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Tracking job not found in this project and scene",
			});
		if (!skipStatus && entry.job.status !== "complete")
			throw new AgentToolError({
				code: "CONFLICT",
				message: "The tracking job has not finished",
			});
		const chosen = trackIds?.length
			? trackIds.map((id) => {
					const track = entry.tracks.find((candidate) => candidate.id === id);
					if (!track)
						throw new AgentToolError({
							code: "NOT_FOUND",
							message: `Track ${id} is not in this job`,
						});
					return track;
				})
			: entry.tracks;
		if (chosen.length === 0)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "Nothing was tracked in this clip",
			});
		const found = findClip(this.allTracks(), entry.job.clipId);
		if (
			!found ||
			(found.element.type !== "video" && found.element.type !== "image")
		)
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "The analysed clip no longer exists",
			});
		const element = found.element as VisualClip;
		if (fingerprint(element) !== entry.fingerprint)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message:
					"The clip was trimmed, retimed or replaced after tracking. Track again.",
			});
		const patch = trackedMosaicPatch({
			effects: element.effects,
			animations: element.animations,
			tracks: chosen,
			clipDuration: element.duration / TICKS_PER_SECOND,
			blockSize,
			shape,
			padding,
			makeId: generateUUID,
		});
		execute(
			new UpdateElementsCommand({
				updates: [
					{
						trackId: found.track.id,
						elementId: element.id,
						patch: {
							effects: patch.effects,
							animations: patch.animations,
						} as Partial<TimelineElement>,
					},
				],
			}),
		);
		return { effectIds: patch.effectIds };
	}

	get({ jobId }: { jobId: string }): TrackingJob {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Tracking job not found in this project and scene",
			});
		return structuredClone(entry.job);
	}

	async wait({ jobId }: { jobId: string }): Promise<TrackingJob> {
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

const managers = new WeakMap<EditorCore, TrackingJobs>();
export function trackingJobs({ editor }: { editor: EditorCore }): TrackingJobs {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new TrackingJobs({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
