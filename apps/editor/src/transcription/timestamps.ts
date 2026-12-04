import type { TranscriptionSegment, TranscriptionWord } from "./types";

/** Normalize Whisper's word chunks in timeline-audio seconds. No equal-time guesses. */
export function normalizeWordTimestamps({
	text,
	chunks = [],
	duration,
	audio,
}: {
	text: string;
	chunks?: Array<{ text: string; timestamp: [number | null, number | null] }>;
	duration: number;
	/** The recognised audio: word starts that fall in silence move to the speech. */
	audio?: { samples: Float32Array; sampleRate: number };
}): {
	text: string;
	words: TranscriptionWord[];
	segments: TranscriptionSegment[];
} {
	const words: TranscriptionWord[] = [];
	if (!Number.isFinite(duration) || duration <= 0)
		return { text, words, segments: [] };
	for (let index = 0; index < chunks.length; index++) {
		const chunk = chunks[index];
		const rawStart = chunk.timestamp?.[0];
		if (
			!chunk.text.trim() ||
			typeof rawStart !== "number" ||
			!Number.isFinite(rawStart)
		)
			continue;
		const nextStart = chunks[index + 1]?.timestamp?.[0];
		const rawEnd =
			chunk.timestamp?.[1] ??
			(typeof nextStart === "number" && Number.isFinite(nextStart)
				? nextStart
				: duration);
		if (!Number.isFinite(rawEnd)) continue;
		const start = Math.max(0, rawStart, words.at(-1)?.end ?? 0);
		const end = Math.min(duration, rawEnd);
		if (end <= start) continue;
		words.push({ text: chunk.text, start, end });
	}
	const aligned = audio ? alignWordStartsToSpeech({ words, ...audio }) : words;
	return {
		text,
		words: aligned,
		segments: aligned.map((word) => ({ ...word })),
	};
}

const FRAME_SECONDS = 0.02;
/** Leading silence inside a word longer than this is treated as a timing error. */
const MIN_LEADING_SILENCE = 0.15;
/** Keep a little lead-in before the detected onset. */
const ONSET_LEAD = 0.05;

/**
 * Whisper's word timestamps pull the first word after a pause back to the
 * end of the previous word, so a caption can appear seconds before anyone
 * speaks (measured on Korean speech, K-031). When a word starts with more
 * than MIN_LEADING_SILENCE of silence (20 ms RMS below a level relative to
 * the loud parts of the audio), its start moves to the sound onset. Words
 * with no sound at all keep their times; ends are left alone.
 */
export function alignWordStartsToSpeech({
	words,
	samples,
	sampleRate,
}: {
	words: TranscriptionWord[];
	samples: Float32Array;
	sampleRate: number;
}): TranscriptionWord[] {
	const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
	const frames = Math.floor(samples.length / frame);
	if (frames === 0 || words.length === 0) return words;
	const rms = new Float32Array(frames);
	for (let f = 0; f < frames; f++) {
		let sum = 0;
		for (let i = f * frame; i < (f + 1) * frame; i++) sum += samples[i] ** 2;
		rms[f] = Math.sqrt(sum / frame);
	}
	const sorted = Array.from(rms).sort((a, b) => a - b);
	const loud = sorted[Math.floor((sorted.length - 1) * 0.95)];
	// 30 dB under the loud parts, never below about -50 dBFS.
	const threshold = Math.max(0.003, loud * 0.03);
	if (loud <= threshold) return words;

	return words.map((word) => {
		const first = Math.floor(word.start / FRAME_SECONDS);
		const last = Math.min(frames, Math.ceil(word.end / FRAME_SECONDS));
		for (let f = Math.max(0, first); f < last; f++) {
			if (rms[f] < threshold) continue;
			const onset = f * FRAME_SECONDS;
			if (onset - word.start < MIN_LEADING_SILENCE) return word;
			const start = Math.min(
				word.end,
				Math.max(word.start, onset - ONSET_LEAD),
			);
			return { ...word, start };
		}
		return word;
	});
}
