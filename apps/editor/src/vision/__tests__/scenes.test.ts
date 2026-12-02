import { expect, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	setupEditor,
	videoClip,
	audioClip,
	tracksOf,
	spans,
	t,
} from "@/agent/__tests__/fixtures";
import type { MediaAsset } from "@/media/types";
import type { FramePixels } from "@/services/vision/service";
import type { SampleFrames } from "../frames";
import * as framesModule from "../frames";
import { sceneSignature, sceneDifference, sceneRanges } from "../scene-cuts";
import { SceneJobs, sceneJobs } from "../scene-jobs";
import { AgentTransactionCommand } from "@/agent/transaction";

const solid = (rgb: [number, number, number]): FramePixels => ({
	width: 1,
	height: 1,
	rgba: new Uint8ClampedArray([...rgb, 255]),
});
const red = solid([255, 0, 0]);
const green = solid([0, 255, 0]);
const blue = solid([0, 0, 255]);
const thumbnail = async () => "data:image/jpeg;base64,test";
const asset: MediaAsset = {
	id: "media-video",
	name: "test.webm",
	type: "video",
	file: new File(["video"], "test.webm"),
};
const samples: SampleFrames = async function* ({ times }) {
	for (let index = 0; index < times.length; index++)
		yield {
			index,
			...(times[index] < 5 ? red : times[index] < 7 ? green : blue),
		};
};

test("spatial colour signature detects hard cuts, tolerates small changes, and notices rearranged regions", () => {
	const difference = (a: FramePixels, b: FramePixels) =>
		sceneDifference({
			previous: sceneSignature(a),
			current: sceneSignature(b),
		});
	expect(difference(red, red)).toBe(0);
	expect(difference(red, blue)).toBeCloseTo(2 / 3, 4);
	expect(difference(red, solid([250, 0, 5]))).toBeLessThan(0.15);
	const left = {
		width: 2,
		height: 1,
		rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]),
	};
	const right = {
		...left,
		rgba: new Uint8ClampedArray([0, 0, 255, 255, 255, 0, 0, 255]),
	};
	expect(difference(left, right)).toBeGreaterThan(0.6);
	expect(() => sceneSignature({ ...red, width: 0 })).toThrow();
});

test("scene ranges cover the clip and suppress short scenes and tiny tails", () => {
	const ranges = sceneRanges({
		duration: 4,
		threshold: 0.4,
		minScene: 0.75,
		samples: [
			{ time: 0.2, score: 1 },
			{ time: 1, score: 0.8 },
			{ time: 1.2, score: 0.8 },
			{ time: 2.5, score: 0.2 },
			{ time: 3, score: 0.7 },
			{ time: 3.8, score: 1 },
		],
	});
	expect(
		ranges.map(({ start, end, representative }) => [
			start,
			end,
			representative,
		]),
	).toEqual([
		[0, 1, 0.5],
		[1, 3, 2],
		[3, 4, 3.5],
	]);
	expect(() =>
		sceneRanges({ duration: 0, threshold: 0.4, minScene: 0.5, samples: [] }),
	).toThrow();
});

test("scene jobs sample trimmed/retimed source times, create thumbnails locally, and split as one undo step", async () => {
	const editor = setupEditor({
		main: [
			{
				...videoClip({ id: "v", start: 0, duration: 3, sourceIn: 3 }),
				retime: { rate: 2 },
			},
		],
		audio: [[audioClip({ id: "a", start: 0, duration: 3 })]],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const jobs = new SceneJobs({ editor, frames: samples, thumbnail });
	try {
		const before = editor.command.getRevision();
		const started = jobs.start({ clipId: "v", interval: 0.25 });
		const result = await jobs.wait({ jobId: started.id });
		expect(result.status).toBe("complete");
		expect(
			result.scenes.map((scene) => [
				scene.start,
				scene.end,
				scene.sourceStart,
				scene.sourceEnd,
			]),
		).toEqual([
			[0, 1, 3, 5],
			[1, 2, 5, 7],
			[2, 3, 7, 9],
		]);
		expect(result.scenes[0].thumbnail).toBeUndefined();
		expect(jobs.getSnapshot()[0].scenes[0].thumbnail).toBe(
			"data:image/jpeg;base64,test",
		);
		expect(editor.command.getRevision()).toBe(before);
		const { AgentTransactionCommand } = await import("@/agent/transaction");
		editor.command.execute({
			command: new AgentTransactionCommand({
				label: "scenes",
				body: (tx) => {
					jobs.split({
						jobId: started.id,
						execute: (command) => tx.run(command),
					});
				},
			}),
		});
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 1],
			[1, 2],
			[2, 3],
		]);
		expect(
			tracksOf(editor).main.elements.map((element) => element.trimStart),
		).toEqual([t(3), t(5), t(7)]);
		expect(spans(tracksOf(editor).audio[0].elements)).toEqual([[0, 3]]);
		editor.command.undo();
		expect(tracksOf(editor).main.elements).toHaveLength(1);
		editor.command.redo();
		expect(tracksOf(editor).main.elements).toHaveLength(3);
	} finally {
		jobs.dispose();
		media.mockRestore();
	}
});

test("invalid ids/settings, cancellation, missing frames and changed clips cannot create valid scene results", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 3 })],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const held = Promise.withResolvers<void>();
	const frames: SampleFrames = async function* () {
		await held.promise;
		yield { index: 0, ...red };
	};
	const jobs = new SceneJobs({ editor, frames, thumbnail });
	try {
		expect(() => jobs.start({ clipId: "missing" })).toThrow("does not exist");
		expect(() => jobs.start({ clipId: "v", interval: Number.NaN })).toThrow(
			"settings",
		);
		const job = jobs.start({ clipId: "v" });
		expect(() => jobs.start({ clipId: "v" })).toThrow("already running");
		jobs.cancel({ jobId: job.id });
		held.resolve();
		expect((await jobs.wait({ jobId: job.id })).status).toBe("cancelled");
		const missing = jobs.start({ clipId: "v" });
		expect((await jobs.wait({ jobId: missing.id })).status).toBe("failed");
		expect(jobs.get({ jobId: missing.id }).scenes).toEqual([]);
		const changed = jobs.start({ clipId: "v" });
		editor.timeline.updateElements({
			updates: [{ trackId: "main", elementId: "v", patch: { duration: t(2) } }],
		});
		expect((await jobs.wait({ jobId: changed.id })).status).toBe("cancelled");
		expect(jobs.get({ jobId: changed.id }).stale).toBe(true);
	} finally {
		jobs.dispose();
		media.mockRestore();
	}
});

test("scene tools return immediate handles and expose cancellation/errors without history", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 3 })],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const frames = spyOn(framesModule, "sampleFrames").mockImplementation(
		async function* ({ times }) {
			for (let index = 0; index < times.length; index++)
				yield { index, ...red };
		},
	);
	// Thumbnail encoding is a browser concern; use no-canvas frames to verify failure and read-tool errors here.
	const jobs = sceneJobs({ editor });
	const registry = createDefaultAgentToolRegistry();
	try {
		const result = registry.execute({
			editor,
			call: { name: "detect_scenes", input: { clipId: "v" } },
		});
		expect(result).toMatchObject({
			ok: true,
			changed: false,
			output: { status: "running" },
		});
		expect(
			registry.execute({
				editor,
				call: { name: "get_scene_job", input: { jobId: "missing" } },
			}),
		).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
		const jobId = jobs.getSnapshot()[0].id;
		expect(
			registry.execute({
				editor,
				call: { name: "cancel_scene_job", input: { jobId } },
			}).ok,
		).toBe(true);
		await jobs.wait({ jobId });
		expect(
			registry.execute({
				editor,
				call: { name: "split_at_scenes", input: { jobId } },
			}),
		).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
		expect(editor.command.canUndo()).toBe(false);
	} finally {
		jobs.dispose();
		frames.mockRestore();
		media.mockRestore();
	}
});

test("one scene is a valid no-op; replaced media and other projects cannot reuse results", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 3 })],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const frames: SampleFrames = async function* ({ times }) {
		for (let index = 0; index < times.length; index++) yield { index, ...red };
	};
	const jobs = new SceneJobs({ editor, frames, thumbnail });
	try {
		const job = jobs.start({ clipId: "v" });
		expect((await jobs.wait({ jobId: job.id })).scenes).toHaveLength(1);
		const before = editor.command.getRevision();
		expect(() =>
			editor.command.execute({
				command: new AgentTransactionCommand({
					label: "scene no-op",
					body: (tx) => {
						jobs.split({
							jobId: job.id,
							execute: (command) => tx.run(command),
						});
					},
				}),
			}),
		).toThrow("No scene boundaries");
		expect(editor.command.getRevision()).toBe(before);
		media.mockReturnValue([
			{ ...asset, file: new File(["different"], "test.webm") },
		]);
		expect(jobs.get({ jobId: job.id }).stale).toBe(true);
		expect(() =>
			jobs.split({ jobId: job.id, execute: (command) => command }),
		).toThrow("clip changed");
		const project = editor.project.getActive();
		editor.project.setActiveProject({
			project: { ...project, metadata: { ...project.metadata, id: "another" } },
		});
		expect(jobs.getSnapshot()).toHaveLength(0);
		expect(() => jobs.get({ jobId: job.id })).toThrow("not found");
	} finally {
		jobs.dispose();
		media.mockRestore();
	}
});
