import { ACTIVITY_FRAME_SECONDS, speechActivity } from "./speech-activity";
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
	const aligned = audio ? alignWordsToSpeech({ words, ...audio }) : words;
	return {
		text,
		words: aligned,
		segments: aligned.map((word) => ({ ...word })),
	};
}

/** Silence inside a word longer than this is treated as a timing error. */
const MIN_SILENCE = 0.15;
/** Keep a little lead-in before the onset and tail after the sound. */
const ONSET_LEAD = 0.05;
const OFFSET_TAIL = 0.1;

/**
 * Whisper's word timestamps run across pauses: the first word after a
 * pause starts at the previous word's end, and a word's end can reach into
 * the following pause (measured on Korean speech, K-031). Captions then
 * appear seconds early or merge two sentences. When a word starts or ends
 * with more than MIN_SILENCE of silence (speechActivity), the start moves
 * to the sound onset and the end to just after the sound. Words with no
 * sound at all keep their times (D-047).
 */
export function alignWordsToSpeech({
	words,
	samples,
	sampleRate,
}: {
	words: TranscriptionWord[];
	samples: Float32Array;
	sampleRate: number;
}): TranscriptionWord[] {
	const { rms, threshold } = speechActivity({ samples, sampleRate });
	if (threshold === 0 || words.length === 0) return words;
	const frames = rms.length;
	return words.map((word) => {
		const first = Math.max(0, Math.floor(word.start / ACTIVITY_FRAME_SECONDS));
		const last = Math.min(frames, Math.ceil(word.end / ACTIVITY_FRAME_SECONDS));
		let onsetFrame = -1;
		let offsetFrame = -1;
		for (let f = first; f < last; f++) {
			if (rms[f] < threshold) continue;
			if (onsetFrame < 0) onsetFrame = f;
			offsetFrame = f;
		}
		if (onsetFrame < 0) return word;
		const onset = onsetFrame * ACTIVITY_FRAME_SECONDS;
		const offset = (offsetFrame + 1) * ACTIVITY_FRAME_SECONDS;
		const start =
			onset - word.start >= MIN_SILENCE
				? Math.max(word.start, onset - ONSET_LEAD)
				: word.start;
		const end =
			word.end - offset >= MIN_SILENCE
				? Math.min(word.end, offset + OFFSET_TAIL)
				: word.end;
		if (start === word.start && end === word.end) return word;
		return { ...word, start, end: Math.max(end, start) };
	});
}
