import { sceneFrameOutputSchema } from "@/agent/frame-content";
import { AgentNoChange, AgentToolError } from "@/agent/errors";
import { requireElement, requireTracks, listTracks } from "@/agent/state";
import type { AgentTransactionScope } from "@/agent/transaction";
import { SplitElementsCommand } from "@/commands";
import type { EditorCore } from "@/core";
import type { VideoElement } from "@/timeline";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import type { FramePixels } from "@/services/vision/service";
import { sampleFrames, type SampleFrames } from "./frames";
import { sceneDifference, sceneRanges, sceneSignature } from "./scene-cuts";

export const MAX_SCENE_FRAMES = 1200;
export const MAX_SCENES = 100;
export interface DetectedScene {
	start: number;
	end: number;
	sourceStart: number;
	sourceEnd: number;
	timelineStart: number;
	timelineEnd: number;
	representative: number;
	sourceRepresentative: number;
	score: number;
	thumbnail?: string;
}
export interface SceneJob {
	id: string;
	projectId: string;
	sceneId: string;
	clipId: string;
	status: "running" | "complete" | "failed" | "cancelled";
	progress: { done: number; total: number };
	sampleInterval: number;
	scenes: DetectedScene[];
	stale?: boolean;
	framesShared?: boolean;
	error?: { code: string; message: string };
}
type Thumbnail = (frame: FramePixels) => Promise<string>;

async function thumbnail(frame: FramePixels): Promise<string> {
	const source = new OffscreenCanvas(frame.width, frame.height);
	const ctx = source.getContext("2d");
	if (!ctx) throw new Error("No thumbnail context");
	const pixels = ctx.createImageData(frame.width, frame.height);
	pixels.data.set(frame.rgba);
	ctx.putImageData(pixels, 0, 0);
	const scale = Math.min(1, 640 / Math.max(frame.width, frame.height));
	const canvas = new OffscreenCanvas(
		Math.max(1, Math.round(frame.width * scale)),
		Math.max(1, Math.round(frame.height * scale)),
	);
	canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
	const blob = await canvas.convertToBlob({
		type: "image/jpeg",
		quality: 0.75,
	});
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return `data:image/jpeg;base64,${btoa(binary)}`;
}

const fingerprint = (element: VideoElement) =>
	JSON.stringify([
		element.mediaId,
		element.startTime,
		element.duration,
		element.trimStart,
		element.retime?.rate ?? 1,
	]);

export class SceneJobs {
	private entries = new Map<
		string,
		{
			job: SceneJob;
			controller: AbortController;
			fingerprint: string;
			file: File;
			promise: Promise<void>;
		}
	>();
	private listeners = new Set<() => void>();
	private snapshot: SceneJob[] = [];
	private unsubscribers: Array<() => void>;
	constructor(
		private readonly options: {
			editor: EditorCore;
			frames?: SampleFrames;
			thumbnail?: Thumbnail;
		},
	) {
		const changed = () => {
			for (const entry of this.entries.values()) {
				if (!this.current(entry.job.id)) {
					entry.job.framesShared = false;
					if (entry.job.status === "running") entry.controller.abort();
				}
			}
			this.notify();
		};
		this.unsubscribers = [
			options.editor.project.subscribe(changed),
			options.editor.scenes.subscribe(changed),
			options.editor.media.subscribe(changed),
		];
	}
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	getSnapshot = () => this.snapshot;
	private inScope(job: SceneJob) {
		const { editor } = this.options;
		return (
			editor.project.getActiveOrNull()?.metadata.id === job.projectId &&
			editor.scenes.getActiveSceneOrNull()?.id === job.sceneId
		);
	}
	private current(id: string): boolean {
		const entry = this.entries.get(id);
		if (!entry || !this.inScope(entry.job)) return false;
		const { editor } = this.options;
		const tracks = editor.scenes.getActiveScene().tracks;
		const element = listTracks({ tracks })
			.flatMap(({ track }) =>
				track.elements.filter(
					(element): element is VideoElement => element.type === "video",
				),
			)
			.find((element) => element.id === entry.job.clipId);
		return (
			!!element &&
			fingerprint(element) === entry.fingerprint &&
			editor.media
				.getAssets()
				.some(
					(asset) => asset.id === element.mediaId && asset.file === entry.file,
				)
		);
	}
	private notify() {
		this.snapshot = [...this.entries.values()]
			.filter(({ job }) => this.inScope(job))
			.map(({ job }) => ({ ...job, stale: !this.current(job.id) }));
		for (const listener of this.listeners) listener();
	}
	start({
		clipId,
		interval = 0.5,
		threshold = 0.45,
		minScene = 0.5,
	}: {
		clipId: string;
		interval?: number;
		threshold?: number;
		minScene?: number;
	}): SceneJob {
		const { editor } = this.options;
		const tracks = requireTracks({ editor });
		const { element } = requireElement({ tracks, clipId });
		if (element.type !== "video")
			throw new AgentToolError({
				code: "UNSUPPORTED",
				message: "Scene detection needs a video clip",
			});
		if (
			!Number.isFinite(interval) ||
			interval < 0.1 ||
			interval > 5 ||
			!Number.isFinite(threshold) ||
			threshold <= 0 ||
			threshold > 1 ||
			!Number.isFinite(minScene) ||
			minScene < 0.1 ||
			minScene > 60
		)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message: "Invalid scene detection settings",
			});
		if ([...this.entries.values()].some(({ job }) => job.status === "running"))
			throw new AgentToolError({
				code: "CONFLICT",
				message: "A scene analysis is already running",
			});
		const asset = editor.media
			.getAssets()
			.find((asset) => asset.id === element.mediaId && asset.type === "video");
		if (!asset)
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Source video is missing",
			});
		const duration = mediaTimeToSeconds({ time: element.duration });
		const rate = element.retime?.rate ?? 1;
		const sourceIn = mediaTimeToSeconds({ time: element.trimStart });
		if (
			!Number.isFinite(rate) ||
			rate <= 0 ||
			!Number.isFinite(sourceIn) ||
			sourceIn < 0
		)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "Invalid clip source timing",
			});
		if (!Number.isFinite(duration) || duration <= 0)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "Clip duration must be positive",
			});
		const sampleInterval = Math.max(interval, duration / MAX_SCENE_FRAMES);
		const times: number[] = [];
		for (
			let index = 0;
			index < Math.min(MAX_SCENE_FRAMES, Math.ceil(duration / sampleInterval));
			index++
		)
			times.push(index * sampleInterval);
		while (this.entries.size >= 5) {
			const first = this.entries.keys().next().value;
			if (first) this.entries.delete(first);
			else break;
		}
		const job: SceneJob = {
			id: crypto.randomUUID(),
			projectId: editor.project.getActive().metadata.id,
			sceneId: editor.scenes.getActiveScene().id,
			clipId,
			status: "running",
			framesShared: false,
			progress: { done: 0, total: times.length },
			sampleInterval,
			scenes: [],
		};
		const controller = new AbortController();
		const check = () => {
			if (controller.signal.aborted)
				throw new DOMException("Scene analysis cancelled", "AbortError");
			if (!this.current(job.id))
				throw new AgentToolError({
					code: "STALE_REVISION",
					message: "The clip changed. Analyze scenes again.",
				});
		};
		const timelineStart = mediaTimeToSeconds({ time: element.startTime });
		const frames = this.options.frames ?? sampleFrames;
		const promise = Promise.resolve()
			.then(async () => {
				check();
				let previous: Float32Array | null = null;
				const scores: Array<{ time: number; score: number }> = [];
				let nextIndex = 0;
				for await (const frame of frames({
					asset,
					times: times.map((time) => sourceIn + time * rate),
					signal: controller.signal,
				})) {
					check();
					if (frame.index !== nextIndex++)
						throw new Error("Some video frames could not be decoded");
					const signature = sceneSignature(frame);
					if (previous)
						scores.push({
							time: times[frame.index],
							score: sceneDifference({ previous, current: signature }),
						});
					previous = signature;
					job.progress = { done: nextIndex, total: times.length };
					this.notify();
				}
				check();
				if (nextIndex !== times.length)
					throw new Error("Some video frames could not be decoded");
				const ranges = sceneRanges({
					samples: scores,
					duration,
					threshold,
					minScene,
				});
				if (ranges.length > MAX_SCENES)
					throw new AgentToolError({
						code: "OUT_OF_RANGE",
						message:
							"Too many scene candidates. Raise the threshold or minimum scene length.",
					});
				job.scenes = ranges.map((range) => ({
					...range,
					sourceStart: sourceIn + range.start * rate,
					sourceEnd: sourceIn + range.end * rate,
					timelineStart: timelineStart + range.start,
					timelineEnd: timelineStart + range.end,
					sourceRepresentative: sourceIn + range.representative * rate,
				}));
				let count = 0;
				for await (const frame of frames({
					asset,
					times: job.scenes.map((scene) => scene.sourceRepresentative),
					signal: controller.signal,
				})) {
					check();
					if (frame.index !== count++)
						throw new Error("Representative frames could not be decoded");
					job.scenes[frame.index].thumbnail = await (
						this.options.thumbnail ?? thumbnail
					)(frame);
				}
				check();
				if (count !== ranges.length)
					throw new Error("Representative frames could not be decoded");
				job.status = "complete";
			})
			.catch((error) => {
				job.status = controller.signal.aborted ? "cancelled" : "failed";
				job.error = {
					code: controller.signal.aborted
						? "CANCELLED"
						: error instanceof AgentToolError
							? error.code
							: "INTERNAL",
					message:
						error instanceof Error ? error.message : "Scene analysis failed",
				};
				job.scenes = [];
			})
			.finally(() => this.notify());
		this.entries.set(job.id, {
			job,
			controller,
			fingerprint: fingerprint(element),
			file: asset.file,
			promise,
		});
		this.notify();
		return this.get({ jobId: job.id });
	}
	get({ jobId }: { jobId: string }): SceneJob {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Scene analysis not found in this project and scene",
			});
		return {
			...entry.job,
			stale: !this.current(jobId),
			scenes: entry.job.scenes.map(
				({ thumbnail: _thumbnail, ...scene }) => scene,
			),
		};
	}
	/** UI-only consent: deliberately not exposed as an agent tool. */
	setFrameSharing({ jobId, allowed }: { jobId: string; allowed: boolean }) {
		const job = this.get({ jobId });
		if (allowed && (job.stale || job.status !== "complete"))
			throw new AgentToolError({
				code: "CONFLICT",
				message: "Only completed, current analysis can be shared",
			});
		const entry = this.entries.get(jobId);
		if (entry) entry.job.framesShared = allowed;
		this.notify();
	}
	getFrames({
		jobId,
		sceneIndexes,
	}: {
		jobId: string;
		sceneIndexes: number[];
	}) {
		const job = this.get({ jobId });
		if (job.stale)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message: "The clip changed. Analyze and allow sharing again.",
			});
		if (job.status !== "complete" || !job.framesShared)
			throw new AgentToolError({
				code: "PERMISSION_DENIED",
				message:
					"Enable AI frame sharing for this analysis in the Scene analysis panel first.",
			});
		if (
			sceneIndexes.length < 1 ||
			sceneIndexes.length > 3 ||
			new Set(sceneIndexes).size !== sceneIndexes.length
		)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message: "Request 1–3 distinct scene indexes (zero-based)",
			});
		const entry = this.entries.get(jobId);
		const frames = sceneIndexes.map((sceneIndex) => {
			const scene = entry?.job.scenes[sceneIndex];
			if (!Number.isInteger(sceneIndex) || sceneIndex < 0 || !scene?.thumbnail)
				throw new AgentToolError({
					code: "OUT_OF_RANGE",
					message: "Scene representative frame not found",
				});
			return {
				sceneIndex,
				start: scene.timelineStart,
				end: scene.timelineEnd,
				sourceTime: scene.sourceRepresentative,
				timelineTime: scene.timelineStart + scene.representative - scene.start,
				mimeType: "image/jpeg" as const,
				data: scene.thumbnail.replace(/^data:image\/jpeg;base64,/, ""),
			};
		});
		const output = sceneFrameOutputSchema.safeParse({ jobId, frames });
		if (!output.success)
			throw new AgentToolError({
				code: "INTERNAL",
				message: "Invalid or oversized representative frame",
			});
		return output.data;
	}

	async wait({ jobId }: { jobId: string }) {
		this.get({ jobId });
		await this.entries.get(jobId)?.promise;
		return this.get({ jobId });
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
	split({
		jobId,
		execute,
	}: {
		jobId: string;
		execute: AgentTransactionScope["run"];
	}): { count: number } {
		const job = this.get({ jobId });
		if (job.status !== "complete")
			throw new AgentToolError({
				code: "CONFLICT",
				message: "Wait for completed scene analysis",
			});
		if (job.stale)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message: "The clip changed. Analyze scenes again.",
			});
		if (job.scenes.length < 2)
			throw new AgentNoChange("No scene boundaries to split");
		const { track } = requireElement({
			tracks: requireTracks({ editor: this.options.editor }),
			clipId: job.clipId,
		});
		for (const scene of job.scenes.slice(1).reverse())
			execute(
				new SplitElementsCommand({
					elements: [{ trackId: track.id, elementId: job.clipId }],
					splitTime: mediaTimeFromSeconds({ seconds: scene.timelineStart }),
				}),
			);
		return { count: job.scenes.length - 1 };
	}
}

const managers = new WeakMap<EditorCore, SceneJobs>();
export function sceneJobs({ editor }: { editor: EditorCore }): SceneJobs {
	let jobs = managers.get(editor);
	if (!jobs) {
		jobs = new SceneJobs({ editor });
		managers.set(editor, jobs);
	}
	return jobs;
}
