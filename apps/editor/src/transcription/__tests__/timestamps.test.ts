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
