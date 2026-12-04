import { expect, test } from "bun:test";
import { splitAudioAtPauses } from "../speech-activity";
import { normalizeWordTimestamps } from "../timestamps";

const RATE = 16000;

/** Tone (speech stand-in) between the given seconds, silence elsewhere. */
function audio(ranges: Array<[number, number]>, seconds: number) {
	const samples = new Float32Array(RATE * seconds);
	for (const [from, to] of ranges)
		for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++)
			samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE);
	return samples;
}

test("short audio is one piece; silent audio has none", () => {
	expect(
		splitAudioAtPauses({ samples: audio([[1, 5]], 10), sampleRate: RATE }),
	).toEqual([{ start: 0, end: 10 }]);
	expect(
		splitAudioAtPauses({ samples: audio([], 10), sampleRate: RATE }),
	).toEqual([]);
});

test("long audio is cut in the middle of the longest pause, never in speech", () => {
	// Sentences with pauses at 9–10 s, 17–19 s (longest), 33–34 s and 47–48 s.
	const speech: Array<[number, number]> = [
		[0, 9],
		[10, 17],
		[19, 33],
		[34, 47],
		[48, 60],
	];
	const pieces = splitAudioAtPauses({
		samples: audio(speech, 60),
		sampleRate: RATE,
		maxSeconds: 28,
	});
	expect(pieces[0]).toEqual({ start: 0, end: 18 });
	for (const piece of pieces) {
		expect(piece.end - piece.start).toBeLessThanOrEqual(28);
		for (const [from, to] of speech) {
			// No cut lands inside a sentence.
			expect(piece.start <= from || piece.start >= to).toBe(true);
		}
	}
	expect(pieces.at(-1)?.end).toBe(60);
	expect(pieces.map((p) => p.start)).toEqual(
		[...pieces.map((p) => p.start)].sort((a, b) => a - b),
	);
});

test("continuous sound without pauses is still cut within the limit", () => {
	const pieces = splitAudioAtPauses({
		samples: audio([[0, 70]], 70),
		sampleRate: RATE,
		maxSeconds: 28,
	});
	expect(pieces.length).toBe(3);
	for (const piece of pieces)
		expect(piece.end - piece.start).toBeLessThanOrEqual(28 + 1e-9);
	expect(pieces.at(-1)?.end).toBe(70);
});

test("a word end that runs into the following pause is pulled back to the sound", () => {
	// Speech 0–1 and 3–4; Whisper stretches the first word to 2.9.
	const { words } = normalizeWordTimestamps({
		text: "하나 둘",
		duration: 5,
		chunks: [
			{ text: "하나", timestamp: [0, 2.9] },
			{ text: " 둘", timestamp: [2.9, 4] },
		],
		audio: {
			samples: audio(
				[
					[0, 1],
					[3, 4],
				],
				5,
			),
			sampleRate: RATE,
		},
	});
	expect(words[0].start).toBe(0);
	expect(words[0].end).toBeCloseTo(1.1, 5);
	// 0.1 s of lead-in is ordinary timing and stays.
	expect(words[1].start).toBe(2.9);
});
