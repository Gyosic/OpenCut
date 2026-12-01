import type { TranscriptionSegment, TranscriptionWord } from "./types";

/** Normalize Whisper's word chunks in timeline-audio seconds. No equal-time guesses. */
export function normalizeWordTimestamps({
	text,
	chunks = [],
	duration,
}: {
	text: string;
	chunks?: Array<{ text: string; timestamp: [number | null, number | null] }>;
	duration: number;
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
	return { text, words, segments: words.map((word) => ({ ...word })) };
}
