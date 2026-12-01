import { expect, spyOn, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { StorageAdapter } from "@/services/storage/types";
import {
	setupEditor,
	tracksOf,
	videoClip,
	spans,
} from "@/agent/__tests__/fixtures";
import { transcribeSource, type SourceTranscript } from "../source";
import { insertSourceCaptions, mapSourceTranscript } from "../source-mapping";

function memoryCache() {
	const data = new Map<string, SourceTranscript>();
	const cache: StorageAdapter<SourceTranscript> = {
		get: async (key) => data.get(key) ?? null,
		set: async (key, value) => {
			data.set(key, structuredClone(value));
		},
		remove: async (key) => {
			data.delete(key);
		},
		list: async () => [...data.keys()],
		clear: async () => {
			data.clear();
		},
	};
	return { cache, data };
}
const asset: MediaAsset = {
	id: "media-video",
	type: "video",
	hasAudio: true,
	name: "source.webm",
	file: new File(["original audio bytes"], "source.webm"),
};
const words = [
	{ text: "처음", start: 0.2, end: 0.5 },
	{ text: " 중간", start: 1.2, end: 1.6 },
	{ text: " 마지막", start: 2.5, end: 2.9 },
];
const dependencies = {
	decode: async () => ({
		samples: new Float32Array(48_000),
		sampleRate: 16_000,
	}),
	transcribe: async () => ({
		text: "처음 중간 마지막",
		words,
		segments: words,
		language: "ko",
	}),
};
const options = {
	projectId: "project-test",
	asset,
	modelId: "whisper-tiny" as const,
	language: "ko" as const,
	signal: new AbortController().signal,
	...dependencies,
};

test("source result persists and cache skips decode/inference, including after a new File instance", async () => {
	const { cache, data } = memoryCache();
	const first = await transcribeSource({ ...options, cache });
	expect(first.cached).toBe(false);
	expect(data.size).toBe(1);
	const second = await transcribeSource({
		...options,
		cache,
		asset: {
			...asset,
			file: new File(["original audio bytes"], "renamed.webm"),
		},
		decode: async () => {
			throw new Error("should not decode");
		},
	});
	expect(second.cached).toBe(true);
	expect(second.transcript.mediaHash).toBe(first.transcript.mediaHash);
	expect(second.transcript.words).toEqual(words);
});

test("content, model, language and force invalidate inference cache; corrupt records cannot be reused", async () => {
	const { cache, data } = memoryCache();
	const first = await transcribeSource({ ...options, cache });
	for (const patch of [
		{ asset: { ...asset, file: new File(["changed"], "source.webm") } },
		{ modelId: "whisper-small" as const },
		{ language: "en" as const },
		{ force: true },
	]) {
		expect(
			(await transcribeSource({ ...options, cache, ...patch })).cached,
		).toBe(false);
	}
	data.set(first.transcript.id, {
		...first.transcript,
		words: [{ text: "corrupt", start: 2, end: 1 }],
	});
	expect((await transcribeSource({ ...options, cache })).cached).toBe(false);
	data.set(first.transcript.id, {
		...first.transcript,
		version: 0,
	} as unknown as SourceTranscript);
	expect((await transcribeSource({ ...options, cache })).cached).toBe(false);
});

test("cancellation and invalid output cannot save a source transcript", async () => {
	const { cache, data } = memoryCache();
	const controller = new AbortController();
	await expect(
		transcribeSource({
			...options,
			cache,
			signal: controller.signal,
			transcribe: async () => {
				controller.abort();
				return dependencies.transcribe();
			},
		}),
	).rejects.toMatchObject({ name: "AbortError" });
	expect(data.size).toBe(0);
	await expect(
		transcribeSource({
			...options,
			cache,
			transcribe: async () => ({
				...(await dependencies.transcribe()),
				words: [{ text: "bad", start: 0, end: 8 }],
			}),
		}),
	).rejects.toThrow();
	expect(data.size).toBe(0);
	await expect(
		transcribeSource({
			...options,
			cache,
			asset: { ...asset, hasAudio: false },
		}),
	).rejects.toThrow("no audio");
});

test("source word mapping respects trims, repeated clips, rate, partial words and disabled audio", async () => {
	const { cache } = memoryCache();
	const { transcript } = await transcribeSource({ ...options, cache });
	const editor = setupEditor({
		main: [
			{
				...videoClip({ id: "fast", start: 0, duration: 0.5, sourceIn: 1 }),
				retime: { rate: 2 },
			},
			videoClip({ id: "repeat", start: 3, duration: 1, sourceIn: 2.4 }),
			{
				...videoClip({ id: "disabled", start: 5, duration: 3 }),
				isSourceAudioEnabled: false,
			},
			{ ...videoClip({ id: "muted", start: 8, duration: 3 }), muted: true },
		],
	});
	const mapped = mapSourceTranscript({
		tracks: tracksOf(editor),
		asset,
		transcript,
	});
	expect(mapped.map((word) => word.elementId)).toEqual(["fast", "repeat"]);
	expect(mapped[0].start).toBeCloseTo(0.1);
	expect(mapped[0].end).toBeCloseTo(0.3);
	expect(mapped[1].start).toBeCloseTo(3.1);
	expect(mapped[1].end).toBeCloseTo(3.5);
	const partial = setupEditor({
		main: [
			videoClip({ id: "partial", start: 0, duration: 0.2, sourceIn: 1.4 }),
		],
	});
	expect(
		mapSourceTranscript({ tracks: tracksOf(partial), asset, transcript })[0]
			.sourceStart,
	).toBe(1.4);
	expect(
		mapSourceTranscript({
			tracks: tracksOf(partial),
			asset: { ...asset, id: "other" },
			transcript,
		}),
	).toEqual([]);
});

test("source captions use the current scene mapping and insert in one undo step", async () => {
	const { cache } = memoryCache();
	const { transcript } = await transcribeSource({ ...options, cache });
	const editor = setupEditor({
		main: [videoClip({ id: "clip", start: 0, duration: 0.6, sourceIn: 1 })],
	});
	const mock = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	try {
		insertSourceCaptions({ editor, asset, transcript });
		expect(spans(tracksOf(editor).overlay[0].elements)).toEqual([[0.2, 0.6]]);
		editor.command.undo();
		expect(tracksOf(editor).overlay).toHaveLength(0);
		editor.command.redo();
		expect(spans(tracksOf(editor).overlay[0].elements)).toEqual([[0.2, 0.6]]);
		expect(() =>
			insertSourceCaptions({
				editor,
				asset,
				transcript: { ...transcript, projectId: "other" },
			}),
		).toThrow("no longer belongs");
	} finally {
		mock.mockRestore();
	}
});
