import { describe, expect, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	setupEditor,
	t,
	tracksOf,
	videoClip,
} from "@/agent/__tests__/fixtures";
import type { MediaAsset } from "@/media/types";
import {
	createProjectArchive,
	readProjectArchive,
} from "@/project/archive/archive";
import type { MediaAnalysis } from "@/project/types";
import { transformProjectV28ToV29 } from "@/services/storage/migrations/transformers/v28-to-v29";
import type { VideoElement } from "@/timeline";
import { mapDescriptionsToTimeline, segmentProblem } from "../analyses";

const video: MediaAsset = {
	id: "media-video",
	name: "screen.webm",
	type: "video",
	duration: 10,
	file: new File([new Uint8Array([1, 2, 3])], "screen.webm", {
		type: "video/webm",
	}),
};

const analysis = (segments: MediaAnalysis["segments"]): MediaAnalysis => ({
	id: "a1",
	mediaId: "media-video",
	kind: "visual-description",
	schemaVersion: 1,
	origin: "ai",
	model: "test-model",
	createdAt: "2026-12-02T00:00:00.000Z",
	segments,
});

const seg = (start: number, end: number, text: string, confidence = 0.8) => ({
	start,
	end,
	text,
	confidence,
});

function setup() {
	// Source 1–5 s at 0–4 s, then source 6–8 s at 2× speed placed at 5–6 s.
	const fast: VideoElement = {
		...videoClip({ id: "v2", start: 5, duration: 1, sourceIn: 6 }),
		retime: { rate: 2 },
	};
	const editor = setupEditor({
		main: [videoClip({ id: "v1", start: 0, duration: 4, sourceIn: 1 }), fast],
	});
	spyOn(editor.media, "getAssets").mockReturnValue([video]);
	return { editor, registry: createDefaultAgentToolRegistry() };
}

describe("saved visual descriptions (T5.3)", () => {
	test("v28 projects migrate to v29 with no analyses; others are untouched", () => {
		const migrated = transformProjectV28ToV29({
			project: { id: "p", version: 28, metadata: { id: "p" }, scenes: [] },
		});
		expect(migrated).toMatchObject({
			skipped: false,
			project: { version: 29, analyses: [] },
		});
		expect(
			transformProjectV28ToV29({ project: { id: "p", version: 27 } }).skipped,
		).toBe(true);
		expect(
			transformProjectV28ToV29({
				project: { id: "p", version: 29, analyses: [1] },
			}),
		).toMatchObject({ skipped: true, project: { analyses: [1] } });
	});

	test("source spans map onto trimmed and retimed clips, filtered by confidence", () => {
		const { editor } = setup();
		const tracks = editor.scenes.getActiveScene().tracks;
		const captions = mapDescriptionsToTimeline({
			tracks,
			analysis: analysis([
				seg(0, 2, "before the trim and into it"),
				seg(2, 3, "middle"),
				seg(4, 7, "spans both clips"),
				seg(9, 10, "after", 0.2),
			]),
			minConfidence: 0.5,
		});
		expect(
			captions.map((caption) => [
				caption.segmentIndex,
				caption.clipId,
				Number(caption.startTime.toFixed(3)),
				Number((caption.startTime + caption.duration).toFixed(3)),
			]),
		).toEqual([
			[0, "v1", 0, 1],
			[1, "v1", 1, 2],
			// Source 4–7: 3–4 on v1 (its source ends at 5), then source 6–7 at 2× = 5–5.5.
			[2, "v1", 3, 4],
			[2, "v2", 5, 5.5],
		]);
		expect(
			segmentProblem({ segments: [seg(0, 2, "a"), seg(1, 3, "b")] }),
		).toMatch("overlap");
		expect(
			segmentProblem({ segments: [seg(0, 12, "a")], mediaDuration: 10 }),
		).toMatch("after the source ends");
	});

	test("the AI saves, lists, inserts as one undo step, replaces and deletes", () => {
		const { editor, registry } = setup();
		const call = (name: string, input: unknown) =>
			registry.execute({ editor, call: { name, input } }) as {
				ok: boolean;
				changed?: boolean;
				output: Record<string, unknown>;
				error?: { code: string };
			};
		const saved = call("save_visual_descriptions", {
			clipId: "v1",
			model: "claude-opus-5-5",
			language: "en",
			segments: [
				{
					sourceStart: 1,
					sourceEnd: 3,
					text: "Settings dialog opens",
					confidence: 0.9,
				},
				{
					sourceStart: 3,
					sourceEnd: 4.5,
					text: "Dark mode toggle",
					confidence: 0.4,
				},
			],
		});
		expect(saved).toMatchObject({ ok: true, changed: true });
		const id = saved.output.id as string;
		const stored = editor.project.getActive().analyses?.[0];
		expect(stored).toMatchObject({
			mediaId: "media-video",
			model: "claude-opus-5-5",
			origin: "ai",
			schemaVersion: 1,
			segments: [
				{ start: 1, end: 3 },
				{ start: 3, end: 4.5 },
			],
		});

		expect(call("get_visual_descriptions", {}).output).toMatchObject({
			analyses: [
				{
					id,
					segments: [
						{ index: 0, onTimeline: [{ clipId: "v1", start: 0, end: 2 }] },
						{ index: 1, onTimeline: [{ clipId: "v1", start: 2, end: 3.5 }] },
					],
				},
			],
		});

		const textTracks = () =>
			tracksOf(editor).overlay.filter((track) => track.type === "text");
		const inserted = call("insert_description_captions", {
			analysisId: id,
			minConfidence: 0.5,
		});
		expect(inserted).toMatchObject({
			ok: true,
			output: {
				captions: [
					{ segmentIndex: 0, start: 0, end: 2, text: "Settings dialog opens" },
				],
			},
		});
		expect(textTracks()).toHaveLength(1);
		expect(textTracks()[0].elements).toHaveLength(1);
		editor.command.undo();
		expect(textTracks()).toHaveLength(0);
		expect(editor.project.getActive().analyses).toHaveLength(1);

		const replaced = call("save_visual_descriptions", {
			mediaId: "media-video",
			model: "other",
			replaceAnalysisId: id,
			segments: [
				{ sourceStart: 0, sourceEnd: 1, text: "Desktop", confidence: 0.7 },
			],
		});
		expect(replaced.ok).toBe(true);
		expect(editor.project.getActive().analyses).toMatchObject([
			{ id, model: "other", segments: [{ text: "Desktop" }] },
		]);
		editor.command.undo();
		expect(editor.project.getActive().analyses?.[0].model).toBe(
			"claude-opus-5-5",
		);

		expect(call("delete_visual_descriptions", { analysisId: id }).ok).toBe(
			true,
		);
		expect(editor.project.getActive().analyses).toEqual([]);
		editor.command.undo();
		expect(editor.project.getActive().analyses).toHaveLength(1);
		editor.command.undo();
		expect(editor.project.getActive().analyses ?? []).toHaveLength(0);
	});

	test("rejects bad input with codes and without changing anything", () => {
		const { editor, registry } = setup();
		const code = (name: string, input: unknown) =>
			(
				registry.execute({ editor, call: { name, input } }) as {
					error?: { code: string };
				}
			).error?.code;
		const one = [{ sourceStart: 0, sourceEnd: 1, text: "x", confidence: 0.5 }];
		const revision = editor.command.getRevision();
		expect(
			code("save_visual_descriptions", { model: "m", segments: one }),
		).toBe("INVALID_INPUT");
		expect(
			code("save_visual_descriptions", {
				clipId: "v1",
				mediaId: "media-video",
				model: "m",
				segments: one,
			}),
		).toBe("INVALID_INPUT");
		expect(
			code("save_visual_descriptions", {
				clipId: "v1",
				model: "m",
				segments: [
					{ sourceStart: 0, sourceEnd: 2, text: "a", confidence: 0.5 },
					{ sourceStart: 1, sourceEnd: 3, text: "b", confidence: 0.5 },
				],
			}),
		).toBe("OUT_OF_RANGE");
		expect(
			code("save_visual_descriptions", {
				clipId: "v1",
				model: "m",
				segments: [
					{ sourceStart: 9, sourceEnd: 30, text: "a", confidence: 0.5 },
				],
			}),
		).toBe("OUT_OF_RANGE");
		expect(
			code("save_visual_descriptions", {
				clipId: "nope",
				model: "m",
				segments: one,
			}),
		).toBe("NOT_FOUND");
		expect(
			code("save_visual_descriptions", {
				clipId: "v1",
				model: "m",
				sceneJobId: "gone",
				segments: one,
			}),
		).toBe("NOT_FOUND");
		expect(code("insert_description_captions", { analysisId: "nope" })).toBe(
			"NOT_FOUND",
		);
		expect(editor.command.getRevision()).toBe(revision);

		// Saved, but nothing of it is on the timeline.
		registry.execute({
			editor,
			call: {
				name: "save_visual_descriptions",
				input: {
					clipId: "v1",
					model: "m",
					segments: [
						{ sourceStart: 9.2, sourceEnd: 10, text: "end", confidence: 0.9 },
					],
				},
			},
		});
		const id = editor.project.getActive().analyses?.[0].id;
		expect(code("insert_description_captions", { analysisId: id })).toBe(
			"OUT_OF_RANGE",
		);
		expect(
			code("insert_description_captions", {
				analysisId: id,
				segmentIndexes: [3],
			}),
		).toBe("OUT_OF_RANGE");
	});

	test("backups keep analyses, drop orphans, and v28 backups still import", async () => {
		const { editor } = setup();
		const project = editor.project.getActive();
		project.analyses = [
			analysis([seg(1, 2, "한국어 설명", 0.6)]),
			{ ...analysis([seg(0, 1, "gone")]), id: "a2", mediaId: "deleted-media" },
		];
		const archive = await createProjectArchive({
			project,
			mediaAssets: [video],
		});
		const restored = await readProjectArchive({ file: archive });
		expect(restored.project.analyses).toEqual([project.analyses[0]]);

		// The same backup written by v28 (no analyses field).
		const header = new Uint8Array(await archive.slice(0, 44).arrayBuffer());
		const length = new DataView(header.buffer).getUint32(8, true);
		const manifest = JSON.parse(await archive.slice(44, 44 + length).text());
		manifest.project.version = 28;
		delete manifest.project.analyses;
		const json = new Blob([JSON.stringify(manifest)]);
		new DataView(header.buffer).setUint32(8, json.size, true);
		header.set(
			new Uint8Array(
				await crypto.subtle.digest("SHA-256", await json.arrayBuffer()),
			),
			12,
		);
		const old = await readProjectArchive({
			file: new Blob([header, json, archive.slice(44 + length)]),
		});
		expect(old.project.version).toBe(29);
		expect(old.project.analyses).toEqual([]);
		expect(t(1)).toBeGreaterThan(0);
	});
});
