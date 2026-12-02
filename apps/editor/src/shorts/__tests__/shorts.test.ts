import { describe, expect, mock, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	setupEditor,
	t,
	textClip,
	tracksOf,
	videoClip,
} from "@/agent/__tests__/fixtures";
import type { MediaAsset } from "@/media/types";
import type { TextElement, VideoElement } from "@/timeline";
import { mediaTimeToSeconds } from "@/wasm";
import { SHORT_CANVAS, coverFactor, reframePatches } from "../reframe";
import { ShortJobs } from "../short-jobs";

const landscape: MediaAsset = {
	id: "media-video",
	name: "screen.webm",
	type: "video",
	width: 1920,
	height: 1080,
	duration: 10,
	file: new File(["v"], "screen.webm"),
};

function setup() {
	const pip: VideoElement = {
		...videoClip({ id: "pip", start: 0, duration: 10 }),
		transform: {
			scaleX: 0.3,
			scaleY: 0.3,
			position: { x: 600, y: -300 },
			rotate: 0,
		},
	};
	const caption: TextElement = {
		...textClip({
			id: "cap",
			start: 4,
			duration: 1,
			content: "Click Settings",
		}),
		fontSize: 60,
		transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 400 }, rotate: 0 },
	};
	const editor = setupEditor({
		main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		text: [[caption]],
	});
	spyOn(editor.media, "getAssets").mockReturnValue([landscape]);
	return { editor, pip };
}

describe("short reframing (T5.6)", () => {
	test("cover factor and per-clip reframe", () => {
		expect(
			coverFactor({
				source: { width: 1920, height: 1080 },
				canvas: SHORT_CANVAS,
			}),
		).toBeCloseTo((1920 / 1080) ** 2, 5);
		expect(
			coverFactor({
				source: { width: 1080, height: 1920 },
				canvas: SHORT_CANVAS,
			}),
		).toBe(1);
		const { editor, pip } = setup();
		const tracks = editor.scenes.getActiveScene().tracks;
		const withPip = {
			...tracks,
			main: { ...tracks.main, elements: [...tracks.main.elements, pip] },
		};
		const patches = reframePatches({
			tracks: withPip,
			from: { width: 1920, height: 1080 },
			to: SHORT_CANVAS,
			fit: "cover",
			mediaSize: () => ({ width: 1920, height: 1080 }),
		});
		const byId = Object.fromEntries(
			patches.map((update) => [update.elementId, update.patch]),
		);
		expect(byId.v1).toMatchObject({
			transform: { scaleX: 3.16, position: { x: 0, y: 0 } },
		});
		// Picture-in-picture keeps its size relative to the frame and its corner.
		expect(byId.pip).toMatchObject({
			transform: { scaleX: 0.3, position: { x: 337.5, y: -533.333 } },
		});
		// Text keeps the same share of the frame width: 60 × (0.5625 / 1.778).
		expect(byId.cap).toMatchObject({
			fontSize: 18.984,
			transform: { scaleX: 1, position: { x: 0, y: 711.111 } },
		});
		const contain = reframePatches({
			tracks,
			from: { width: 1920, height: 1080 },
			to: SHORT_CANVAS,
			fit: "contain",
			mediaSize: () => ({ width: 1920, height: 1080 }),
		});
		expect(
			contain.find((update) => update.elementId === "v1")?.patch,
		).toMatchObject({
			transform: { scaleX: 1 },
		});
	});

	test("make_short_format cuts to highlights, reframes and changes the canvas in one undo step", () => {
		const { editor } = setup();
		const registry = createDefaultAgentToolRegistry();
		const before = structuredClone(editor.scenes.getActiveScene().tracks);
		const revision = editor.command.getRevision();
		const result = registry.execute({
			editor,
			call: {
				name: "make_short_format",
				input: {
					keepRanges: [
						{ start: 4, end: 6 },
						{ start: 2, end: 3 },
					],
					fit: "cover",
				},
			},
		});
		expect(result).toMatchObject({
			ok: true,
			output: {
				cuts: 3,
				durationBefore: 10,
				durationAfter: 3,
				reframedClips: 3,
			},
		});
		expect(editor.command.getRevision()).toBe(revision + 1);
		const project = editor.project.getActive();
		expect(project.settings).toMatchObject({
			canvasSize: SHORT_CANVAS,
			background: { type: "blur" },
			originalCanvasSize: { width: 1920, height: 1080 },
		});
		const video = tracksOf(editor).main.elements as VideoElement[];
		expect(
			video.map((clip) => [
				mediaTimeToSeconds({ time: clip.startTime }),
				clip.transform.scaleX,
			]),
		).toEqual([
			[0, 3.16],
			[1, 3.16],
		]);
		// The caption (4–5 s) moved with its scene to 1–2 s.
		const caption = tracksOf(editor).overlay[0].elements[0] as TextElement;
		expect(caption.startTime).toBe(t(1));
		editor.command.undo();
		expect(editor.project.getActive().settings.canvasSize).toEqual({
			width: 1920,
			height: 1080,
		});
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(
			registry.execute({
				editor,
				call: {
					name: "make_short_format",
					input: { keepRanges: [{ start: 12, end: 14 }] },
				},
			}),
		).toMatchObject({ ok: false, error: { code: "OUT_OF_RANGE" } });
		expect(editor.command.getRevision()).toBe(revision + 2);
	});

	test("create_short copies, opens the copy and reformats only the copy", async () => {
		const { editor } = setup();
		const save = spyOn(editor.project, "saveCurrentProject").mockResolvedValue(
			undefined,
		);
		const original = editor.project.getActive();
		const duplicate = mock(async () => "copy-1");
		const open = mock(async ({ projectId }: { projectId: string }) => {
			editor.project.setActiveProject({
				project: {
					...original,
					metadata: { ...original.metadata, id: projectId },
				},
			});
		});
		const jobs = new ShortJobs({ editor, duplicate, open });
		const started = jobs.start({
			fit: "contain",
			background: "blur",
			name: "Promo",
		});
		expect(started.status).toBe("running");
		expect(() => jobs.start({ fit: "contain", background: "blur" })).toThrow(
			expect.objectContaining({ code: "CONFLICT" }),
		);
		const done = await jobs.wait({ jobId: started.id });
		expect(done).toMatchObject({
			status: "complete",
			sourceProjectId: original.metadata.id,
			projectId: "copy-1",
			result: { reframedClips: 2 },
		});
		expect(duplicate).toHaveBeenCalledWith({
			projectId: original.metadata.id,
			name: "Promo",
		});
		expect(save).toHaveBeenCalledTimes(2);
		expect(editor.project.getActive().metadata.id).toBe("copy-1");
		expect(editor.project.getActive().settings.canvasSize).toEqual(
			SHORT_CANVAS,
		);
		// The original object was never edited.
		expect(original.settings.canvasSize).toEqual({ width: 1920, height: 1080 });

		const failing = new ShortJobs({
			editor,
			duplicate,
			open: async () => {},
		});
		editor.project.setActiveProject({ project: original });
		const failed = await failing.wait({
			jobId: failing.start({ fit: "cover", background: "keep" }).id,
		});
		expect(failed).toMatchObject({
			status: "failed",
			error: { code: "CONFLICT" },
		});
		save.mockRestore();
	});
});
