import { expect, test } from "bun:test";
import { normalizeWordTimestamps } from "../timestamps";
import { buildCaptionChunks } from "../caption";

test("retains model word timing rather than dividing a sentence uniformly", () => {
	const { words, segments } = normalizeWordTimestamps({
		text: "안녕하세요 화면을 엽니다",
		duration: 8,
		chunks: [
			{ text: "안녕하세요", timestamp: [0.4, 1.1] },
			{ text: " 화면을", timestamp: [2.8, 3.2] },
			{ text: " 엽니다", timestamp: [3.3, 4.1] },
		],
	});
	expect(words).toHaveLength(3);
	const cues = buildCaptionChunks({ segments, words, wordsPerChunk: 2 });
	expect(cues.map(({ text, startTime }) => ({ text, startTime }))).toEqual([
		{ text: "안녕하세요", startTime: 0.4 },
		{ text: "화면을 엽니다", startTime: 2.8 },
	]);
	expect(cues[0].duration).toBeCloseTo(0.8);
	expect(cues[1].duration).toBeCloseTo(1.3);
});

test("short captions never push later speech or extend beyond the audio", () => {
	const words = [
		{ text: "하나", start: 0, end: 0.1 },
		{ text: " 둘", start: 0.2, end: 0.3 },
		{ text: " 셋", start: 0.4, end: 0.5 },
	];
	const cues = buildCaptionChunks({
		segments: [],
		words,
		wordsPerChunk: 1,
		audioDuration: 0.5,
	});
	expect(cues.map((cue) => cue.startTime)).toEqual([0, 0.2, 0.4]);
	expect(cues.map((cue) => cue.duration)).toEqual([
		0.2, 0.2, 0.09999999999999998,
	]);
});

test("keeps punctuation and languages without spaces exactly as the model emitted them", () => {
	const words = [
		{ text: "打开", start: 0, end: 0.3 },
		{ text: "设置", start: 0.3, end: 0.6 },
		{ text: "。", start: 0.6, end: 0.7 },
	];
	expect(buildCaptionChunks({ segments: [], words })[0].text).toBe(
		"打开设置。",
	);
});

test("bounds timestamps and drops malformed or backwards word intervals", () => {
	const result = normalizeWordTimestamps({
		text: "test",
		duration: 5,
		chunks: [
			{ text: " first", timestamp: [-1, 1] },
			{ text: "bad", timestamp: [Number.NaN, 2] },
			{ text: "missing", timestamp: [null, 2] },
			{ text: " backwards", timestamp: [0.2, 0.3] },
			{ text: " last", timestamp: [4, 8] },
		],
	});
	expect(result.words).toEqual([
		{ text: " first", start: 0, end: 1 },
		{ text: " last", start: 4, end: 5 },
	]);
});

test("an absent end is bounded by the next word or audio end, without inventing a start", () => {
	expect(
		normalizeWordTimestamps({
			text: "one two",
			duration: 3,
			chunks: [
				{ text: "one", timestamp: [0.5, null] },
				{ text: " two", timestamp: [2, null] },
			],
		}).words,
	).toEqual([
		{ text: "one", start: 0.5, end: 2 },
		{ text: " two", start: 2, end: 3 },
	]);
	expect(
		normalizeWordTimestamps({ text: "no timing", duration: 3 }).words,
	).toEqual([]);
});

test("legacy segment-only results remain supported", () => {
	expect(
		buildCaptionChunks({
			segments: [{ text: "one two three", start: 1, end: 4 }],
		}),
	).toEqual([{ text: "one two three", startTime: 1, duration: 3 }]);
});

/** 16 kHz audio with tone (speech stand-in) between the given seconds. */
function speechAt(ranges: Array<[number, number]>, seconds: number) {
	const rate = 16000;
	const samples = new Float32Array(rate * seconds);
	for (const [from, to] of ranges)
		for (let i = Math.round(from * rate); i < Math.round(to * rate); i++)
			samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate);
	return { samples, sampleRate: rate };
}

test("a word start Whisper pulled back into a pause moves to the speech", () => {
	// Speech 0.0–1.0 and 3.0–4.0; Whisper says the second word starts at 1.0.
	const { words } = normalizeWordTimestamps({
		text: "하나 둘",
		duration: 5,
		chunks: [
			{ text: "하나", timestamp: [0, 1] },
			{ text: " 둘", timestamp: [1, 4] },
		],
		audio: speechAt(
			[
				[0, 1],
				[3, 4],
			],
			5,
		),
	});
	expect(words[0]).toEqual({ text: "하나", start: 0, end: 1 });
	expect(words[1].start).toBeCloseTo(2.95, 5);
	expect(words[1].end).toBe(4);
});

test("speech alignment keeps words with no or little leading silence and silent audio", () => {
	const chunks: Array<{ text: string; timestamp: [number, number] }> = [
		{ text: "하나", timestamp: [0.9, 2] },
		{ text: " 둘", timestamp: [2.5, 3] },
	];
	// 0.1 s of leading silence is ordinary word timing, not an error.
	const { words } = normalizeWordTimestamps({
		text: "하나 둘",
		duration: 4,
		chunks,
		audio: speechAt([[1, 2]], 4),
	});
	expect(words.map((word) => word.start)).toEqual([0.9, 2.5]);
	const silent = normalizeWordTimestamps({
		text: "하나 둘",
		duration: 4,
		chunks,
		audio: speechAt([], 4),
	});
	expect(silent.words.map((word) => word.start)).toEqual([0.9, 2.5]);
});
