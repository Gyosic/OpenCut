import { expect, spyOn, test } from "bun:test";
import {
	setupEditor,
	tracksOf,
	videoClip,
	spans,
} from "@/agent/__tests__/fixtures";
import { createDefaultAgentToolRegistry } from "@/agent";
import { InsertElementCommand } from "@/commands";
import { generateTimelineCaptions } from "../generate";
import { insertCaptionChunksAsTextTrack } from "@/subtitles/insert";

const result = {
	text: "안녕하세요 화면",
	language: "ko",
	segments: [],
	words: [
		{ text: "안녕하세요", start: 1, end: 1.1 },
		{ text: " 화면", start: 1.2, end: 1.5 },
	],
};
const dependencies = {
	extractAudio: async () => new Blob(),
	decodeAudio: async () => ({
		samples: new Float32Array(80_000),
		sampleRate: 16_000,
	}),
	transcribe: async () => result,
};
const options = { language: "ko" as const, modelId: "whisper-tiny" as const };

test("word-aligned captions insert as one undo step and redo retains timing", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "v1", start: 0, duration: 5 })],
	});
	const before = editor.command.getRevision();
	await generateTimelineCaptions({
		editor,
		signal: new AbortController().signal,
		...options,
		...dependencies,
	});
	expect(spans(tracksOf(editor).overlay[0].elements)).toEqual([[1, 1.8]]);
	expect(editor.command.getRevision()).toBe(before + 1);
	editor.command.undo();
	expect(tracksOf(editor).overlay).toHaveLength(0);
	expect(tracksOf(editor).main.elements).toHaveLength(1);
	editor.command.redo();
	expect(spans(tracksOf(editor).overlay[0].elements)).toEqual([[1, 1.8]]);
});

test("manual edits during recognition reject stale captions while retaining those edits", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "v1", start: 0, duration: 5 })],
	});
	const registry = createDefaultAgentToolRegistry();
	await expect(
		generateTimelineCaptions({
			editor,
			signal: new AbortController().signal,
			...options,
			...dependencies,
			transcribe: async () => {
				registry.execute({
					editor,
					call: {
						name: "add_text",
						input: { text: "수동 편집", start: 0, duration: 2 },
					},
				});
				return result;
			},
		}),
	).rejects.toMatchObject({ code: "STALE_TRANSCRIPTION" });
	expect(tracksOf(editor).overlay).toHaveLength(1);
	expect(tracksOf(editor).overlay[0].elements).toHaveLength(1);
});

test("cancellation during audio preparation never inserts a track", async () => {
	const editor = setupEditor();
	const before = editor.command.getRevision();
	const controller = new AbortController();
	await expect(
		generateTimelineCaptions({
			editor,
			signal: controller.signal,
			...options,
			...dependencies,
			extractAudio: async () => {
				controller.abort();
				return new Blob();
			},
		}),
	).rejects.toMatchObject({ name: "AbortError" });
	expect(tracksOf(editor).overlay).toEqual([]);
	expect(editor.command.getRevision()).toBe(before);
});

test("a caption insertion failure rolls back the track and all earlier captions", () => {
	const editor = setupEditor();
	const before = editor.command.getRevision();
	const execute = InsertElementCommand.prototype.execute;
	let calls = 0;
	const mock = spyOn(
		InsertElementCommand.prototype,
		"execute",
	).mockImplementation(function (this: InsertElementCommand) {
		if (++calls === 2) throw new Error("insert failed");
		return execute.call(this);
	});
	try {
		expect(() =>
			insertCaptionChunksAsTextTrack({
				editor,
				captions: [
					{ text: "하나", startTime: 0, duration: 1 },
					{ text: "둘", startTime: 2, duration: 1 },
				],
			}),
		).toThrow("insert failed");
		expect(tracksOf(editor).overlay).toEqual([]);
		expect(editor.command.getRevision()).toBe(before);
	} finally {
		mock.mockRestore();
	}
});
