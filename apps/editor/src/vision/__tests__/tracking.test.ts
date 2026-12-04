import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import { setupEditor, tracksOf, videoClip } from "@/agent/__tests__/fixtures";
import { resolveEffectParamsAtTime } from "@/animation/effect-param-channel";
import { UpdateElementsCommand } from "@/commands/timeline/element/update-elements";
import type { MediaAsset } from "@/media/types";
import * as service from "@/services/vision/service";
import { VisionService } from "@/services/vision/service";
import type { TimelineElement, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import * as frames from "../frames";
import { trackedMosaicPatch } from "../tracked-mosaic";
import { buildTracks } from "../tracker";
import { TrackingJobs, trackingJobs } from "../tracking-jobs";
import type { Detection, FrameDetections } from "../types";
import {
	decodeYunet,
	nonMaxSuppression,
	yunetInputSize,
	yunetTensor,
} from "../yunet";

const box = (
	x: number,
	y: number,
	label = "face",
	score = 0.9,
	size = 0.1,
): Detection => ({
	label,
	score,
	x,
	y,
	width: size,
	height: size,
});

describe("YuNet pre/post-processing (T4.8)", () => {
	test("letterboxes into 640 × 640 and writes BGR planes", () => {
		expect(yunetInputSize({ width: 1920, height: 1080 })).toEqual({
			scaledWidth: 640,
			scaledHeight: 360,
			inputWidth: 640,
			inputHeight: 640,
		});
		const data = yunetTensor({
			rgba: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]),
			scaledWidth: 2,
			scaledHeight: 1,
			inputWidth: 4,
			inputHeight: 2,
		});
		// Plane order B, G, R; padding stays 0.
		expect([...data.slice(0, 8)]).toEqual([30, 60, 0, 0, 0, 0, 0, 0]);
		expect([...data.slice(8, 10)]).toEqual([20, 50]);
		expect([...data.slice(16, 18)]).toEqual([10, 40]);
	});

	test("decodes the anchor grid into frame fractions and suppresses duplicates", () => {
		const outputs: Record<string, Float32Array> = {};
		for (const stride of [8, 16, 32]) {
			const cells = (640 / stride) ** 2;
			outputs[`cls_${stride}`] = new Float32Array(cells);
			outputs[`obj_${stride}`] = new Float32Array(cells);
			outputs[`bbox_${stride}`] = new Float32Array(cells * 4);
		}
		// Stride 32, row 2, col 5: centre (5.5·32, 2.5·32) = (176, 80), 64 × 96 px.
		const cols = 20;
		const index = 2 * cols + 5;
		outputs.cls_32[index] = 0.9;
		outputs.obj_32[index] = 0.9;
		outputs.bbox_32.set([0.5, 0.5, Math.log(2), Math.log(3)], index * 4);
		// A weaker duplicate at stride 16 on the same face.
		const index16 = 5 * 40 + 11;
		outputs.cls_16[index16] = 0.7;
		outputs.obj_16[index16] = 0.7;
		outputs.bbox_16.set([0, 0, Math.log(4), Math.log(6)], index16 * 4);
		const faces = decodeYunet({
			outputs,
			inputWidth: 640,
			inputHeight: 640,
			scaledWidth: 640,
			scaledHeight: 320,
		});
		expect(faces).toHaveLength(1);
		expect(faces[0].score).toBeCloseTo(0.9, 5);
		expect(faces[0].x).toBeCloseTo(144 / 640, 5);
		expect(faces[0].y).toBeCloseTo(32 / 320, 5);
		expect(faces[0].width).toBeCloseTo(64 / 640, 5);
		expect(faces[0].height).toBeCloseTo(96 / 320, 5);
		expect(
			nonMaxSuppression({
				detections: [box(0, 0, "face", 0.9), box(0.01, 0, "person", 0.8)],
				iouThreshold: 0.3,
			}),
		).toHaveLength(2);
	});
});

describe("tracking (T4.8)", () => {
	test("links moving subjects across frames, survives short gaps, drops noise", () => {
		const frames: FrameDetections[] = [];
		for (let index = 0; index <= 10; index++) {
			const time = index * 0.2;
			const detections = [box(0.1 + index * 0.03, 0.2)];
			// Second face only from frame 3, missing at frame 6 (short gap).
			if (index >= 3 && index !== 6)
				detections.push(box(0.8 - index * 0.02, 0.6));
			// One-frame false positive.
			if (index === 5) detections.push(box(0.5, 0.9, "face", 0.65, 0.04));
			frames.push({ time, detections });
		}
		const tracks = buildTracks({ frames });
		expect(tracks.map((track) => [track.id, track.samples.length])).toEqual([
			[1, 11],
			[2, 7],
		]);
		expect(tracks[0].samples[10].x).toBeCloseTo(0.4, 5);
		expect(tracks[1].samples.map((sample) => sample.time)).not.toContain(1.2);
		expect(buildTracks({ frames, minSamples: 1 })).toHaveLength(3);
		// Different labels never merge.
		expect(
			buildTracks({
				frames: [
					{ time: 0, detections: [box(0.1, 0.1, "person")] },
					{ time: 0.2, detections: [box(0.1, 0.1, "car")] },
				],
				minSamples: 1,
			}).map((track) => track.label),
		).toEqual(["person", "car"]);
	});

	test("the tracked mosaic follows the samples and hides outside the sighting", () => {
		let id = 0;
		const makeId = () => `id${++id}`;
		const patch = trackedMosaicPatch({
			effects: [{ id: "keep", type: "blur", params: {}, enabled: true }],
			animations: undefined,
			tracks: [
				{
					id: 1,
					label: "face",
					score: 0.9,
					samples: [
						{ time: 1, x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
						{ time: 2, x: 0.4, y: 0.2, width: 0.1, height: 0.1 },
					],
				},
			],
			clipDuration: 4,
			padding: 0,
			makeId,
		});
		expect(patch.effects.map((effect) => effect.type)).toEqual([
			"blur",
			"mosaic",
		]);
		const mosaic = patch.effects[1];
		expect(mosaic.params).toMatchObject({ shape: "ellipse", blockSize: 24 });
		const at = (seconds: number) =>
			resolveEffectParamsAtTime({
				effectId: mosaic.id,
				params: mosaic.params,
				animations: patch.animations,
				localTime: Math.round(seconds * TICKS_PER_SECOND),
			});
		expect(at(0.5)).toMatchObject({ x: 100, y: 100 });
		expect(at(1)).toMatchObject({ x: 20, y: 20, width: 10, height: 10 });
		expect(Number(at(1.5).x)).toBeCloseTo(30, 3);
		expect(at(2)).toMatchObject({ x: 40 });
		expect(at(3)).toMatchObject({ x: 100, y: 100 });
	});
});

describe("tracking jobs (T4.8)", () => {
	const asset: MediaAsset = {
		id: "media-video",
		type: "video",
		name: "street.mp4",
		file: new File(["v"], "street.mp4"),
	};
	const setup = () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 2, sourceIn: 1 })],
		});
		spyOn(editor.media, "getAssets").mockReturnValue([asset]);
		return editor;
	};
	const fakeFrames: frames.SampleFrames = async function* ({ times }) {
		for (let index = 0; index < times.length; index++)
			yield { index, width: 4, height: 4, rgba: new Uint8ClampedArray(64) };
	};
	const sourceTimes: number[][] = [];
	const recordingFrames: frames.SampleFrames = (args) => {
		sourceTimes.push(args.times);
		return fakeFrames(args);
	};
	/** A face moving right and a person; detect reads the frame index via a counter. */
	const fakeDetect = () => {
		let call = 0;
		return (async ({ kind }) => {
			const index = call++;
			return kind === "face"
				? [box(0.1 + index * 0.05, 0.3)]
				: [box(0.5, 0.5, "person", 0.8, 0.3), box(0.1, 0.1, "dog", 0.7, 0.2)];
		}) as service.DetectFrame;
	};
	const mosaics = (editor: ReturnType<typeof setup>) =>
		((tracksOf(editor).main.elements[0] as VideoElement).effects ?? []).filter(
			(effect) => effect.type === "mosaic",
		);

	afterEach(() => {
		sourceTimes.length = 0;
	});

	test("samples source times, tracks, and applies a moving mosaic in one undo step", async () => {
		const editor = setup();
		const jobs = new TrackingJobs({
			editor,
			detect: fakeDetect(),
			frames: recordingFrames,
		});
		const revision = editor.command.getRevision();
		const started = jobs.start({
			clipId: "v1",
			kind: "face",
			fps: 5,
			apply: "mosaic",
		});
		expect(started).toMatchObject({
			status: "running",
			progress: { total: 10 },
		});
		const done = await jobs.wait({ jobId: started.id });
		expect(done).toMatchObject({
			status: "complete",
			progress: { done: 10, total: 10 },
			tracks: [{ id: 1, label: "face", start: 0, end: 1.8, samples: 10 }],
		});
		expect(done.applied?.effectIds).toHaveLength(1);
		// Clip-local 0 s is source 1 s (trimmed start).
		expect(sourceTimes[0][0]).toBeCloseTo(1, 5);
		expect(sourceTimes[0][9]).toBeCloseTo(2.8, 5);
		expect(editor.command.getRevision()).toBe(revision + 1);
		expect(mosaics(editor)).toHaveLength(1);
		editor.command.undo();
		expect(mosaics(editor)).toHaveLength(0);

		// Apply again later, only after checking the clip is unchanged.
		jobs.applyMosaic({ jobId: started.id, trackIds: [1], shape: "rectangle" });
		expect(mosaics(editor)[0].params.shape).toBe("rectangle");
		expect(() =>
			jobs.applyMosaic({ jobId: started.id, trackIds: [7] }),
		).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));
		editor.command.execute({
			command: new UpdateElementsCommand({
				updates: [
					{
						trackId: "main",
						elementId: "v1",
						patch: {
							duration: Math.round(1.5 * TICKS_PER_SECOND),
						} as Partial<TimelineElement>,
					},
				],
			}),
		});
		expect(() => jobs.applyMosaic({ jobId: started.id })).toThrow(
			expect.objectContaining({ code: "STALE_REVISION" }),
		);
	});

	test("object labels filter, nothing found, bad clips and cancel", async () => {
		const editor = setup();
		const jobs = new TrackingJobs({
			editor,
			detect: fakeDetect(),
			frames: fakeFrames,
		});
		const people = await jobs.wait({
			jobId: jobs.start({ clipId: "v1", kind: "object", labels: ["Person"] })
				.id,
		});
		expect(people.tracks.map((track) => track.label)).toEqual(["person"]);
		expect(mosaics(editor)).toHaveLength(0);

		const empty = new TrackingJobs({
			editor,
			detect: async () => [],
			frames: fakeFrames,
		});
		const none = await empty.wait({
			jobId: empty.start({ clipId: "v1", kind: "face", apply: "mosaic" }).id,
		});
		expect(none).toMatchObject({ status: "complete", tracks: [] });
		expect(none.applied).toBeUndefined();
		expect(() => empty.applyMosaic({ jobId: none.id })).toThrow(
			expect.objectContaining({ code: "OUT_OF_RANGE" }),
		);
		expect(() => empty.start({ clipId: "nope", kind: "face" })).toThrow(
			expect.objectContaining({ code: "NOT_FOUND" }),
		);

		const hanging = new TrackingJobs({
			editor,
			frames: fakeFrames,
			detect: ({ signal }) =>
				new Promise((_, reject) =>
					signal.addEventListener("abort", () =>
						reject(new DOMException("x", "AbortError")),
					),
				),
		});
		const pending = hanging.start({
			clipId: "v1",
			kind: "face",
			apply: "mosaic",
		});
		expect(() => hanging.start({ clipId: "v1", kind: "face" })).toThrow(
			expect.objectContaining({ code: "CONFLICT" }),
		);
		hanging.cancel({ jobId: pending.id });
		expect(await hanging.wait({ jobId: pending.id })).toMatchObject({
			status: "cancelled",
		});
		expect(mosaics(editor)).toHaveLength(0);
	});

	test("agent tools track, read and apply chosen tracks", async () => {
		const editor = setup();
		const frameSpy = spyOn(frames, "sampleFrames").mockImplementation(
			fakeFrames,
		);
		const serviceSpy = spyOn(service, "visionService").mockReturnValue({
			detect: fakeDetect(),
		} as unknown as VisionService);
		try {
			const registry = createDefaultAgentToolRegistry();
			const started = registry.execute({
				editor,
				call: {
					name: "track_objects",
					input: { clipId: "v1", kind: "object" },
				},
			});
			expect(started).toMatchObject({
				ok: true,
				output: { status: "running" },
			});
			const jobId = (started as { output: { id: string } }).output.id;
			await trackingJobs({ editor }).wait({ jobId });
			const read = registry.execute({
				editor,
				call: { name: "get_tracking_job", input: { jobId } },
			});
			expect(read).toMatchObject({ ok: true, output: { status: "complete" } });
			const tracks = (
				read as { output: { tracks: Array<{ id: number; label: string }> } }
			).output.tracks;
			expect(tracks.map((track) => track.label).sort()).toEqual([
				"dog",
				"person",
			]);
			const person = tracks.find((track) => track.label === "person");
			const applied = registry.execute({
				editor,
				call: {
					name: "apply_tracked_mosaic",
					input: { jobId, trackIds: [person?.id] },
				},
			});
			expect(applied).toMatchObject({ ok: true, changed: true });
			expect(mosaics(editor)).toHaveLength(1);
			expect(
				registry.execute({ editor, call: { name: "undo", input: {} } }),
			).toMatchObject({ ok: true });
			expect(mosaics(editor)).toHaveLength(0);
			expect(
				registry.execute({
					editor,
					call: {
						name: "track_objects",
						input: { clipId: "v1", kind: "plates" },
					},
				}),
			).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
		} finally {
			frameSpy.mockRestore();
			serviceSpy.mockRestore();
		}
	});
});

describe("vision service (T4.8)", () => {
	test("routes worker results, surfaces errors and terminates on cancel", async () => {
		const workers: Array<{
			terminated: boolean;
			posted: unknown[];
			reply: (data: unknown) => void;
		}> = [];
		const create = () => {
			const worker = {
				terminated: false,
				posted: [] as unknown[],
				onmessage: null as ((event: MessageEvent) => void) | null,
				onerror: null as unknown,
				postMessage(message: unknown) {
					this.posted.push(message);
				},
				terminate() {
					this.terminated = true;
				},
				reply(data: unknown) {
					this.onmessage?.({ data } as MessageEvent);
				},
			};
			workers.push(worker);
			return worker as unknown as Worker;
		};
		const vision = new VisionService(create);
		const frame = { width: 1, height: 1, rgba: new Uint8ClampedArray(4) };
		const first = vision.detect({
			kind: "face",
			frame,
			minScore: 0.6,
			signal: new AbortController().signal,
		});
		workers[0].reply({ type: "result", id: 1, detections: [box(0, 0)] });
		expect(await first).toHaveLength(1);
		const failing = vision.detect({
			kind: "face",
			frame,
			minScore: 0.6,
			signal: new AbortController().signal,
		});
		workers[0].reply({
			type: "error",
			id: 2,
			message: "Face model download failed (503)",
		});
		await expect(failing).rejects.toThrow("download failed");
		const controller = new AbortController();
		const cancelled = vision.detect({
			kind: "object",
			frame,
			minScore: 0.5,
			signal: controller.signal,
		});
		controller.abort();
		await expect(cancelled).rejects.toThrow();
		expect(workers[0].terminated).toBe(true);
		// The next request starts a fresh worker.
		void vision.detect({
			kind: "face",
			frame,
			minScore: 0.6,
			signal: new AbortController().signal,
		});
		expect(workers).toHaveLength(2);
	});
});
