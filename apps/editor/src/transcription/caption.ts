import type {
	TranscriptionSegment,
	TranscriptionWord,
	CaptionChunk,
} from "@/transcription/types";
import {
	DEFAULT_WORDS_PER_CAPTION,
	MIN_CAPTION_DURATION_SECONDS,
} from "@/transcription/caption-defaults";

export function buildCaptionChunks({
	segments,
	wordsPerChunk = DEFAULT_WORDS_PER_CAPTION,
	minDuration = MIN_CAPTION_DURATION_SECONDS,
	words,
	audioDuration,
}: {
	segments: TranscriptionSegment[];
	wordsPerChunk?: number;
	minDuration?: number;
	words?: TranscriptionWord[];
	audioDuration?: number;
}): CaptionChunk[] {
	if (
		!Number.isInteger(wordsPerChunk) ||
		wordsPerChunk < 1 ||
		!Number.isFinite(minDuration) ||
		minDuration < 0
	)
		throw new Error("Invalid caption grouping options");
	if (words?.length) {
		const groups: TranscriptionWord[][] = [];
		for (const word of words) {
			const group = groups.at(-1);
			const previous = group?.at(-1);
			if (
				!group ||
				!previous ||
				group.length >= wordsPerChunk ||
				word.start - previous.end >= 0.8 ||
				/[.!?。！？]$/.test(previous.text.trim())
			)
				groups.push([word]);
			else group.push(word);
		}
		return groups
			.map((group, index) => {
				const startTime = group[0].start;
				const end = Math.min(
					Math.max(group[group.length - 1].end, startTime + minDuration),
					groups[index + 1]?.[0].start ?? Number.POSITIVE_INFINITY,
					audioDuration ?? Number.POSITIVE_INFINITY,
				);
				return {
					text: group
						.map((word) => word.text)
						.join("")
						.trim(),
					startTime,
					duration: end - startTime,
				};
			})
			.filter((cue) => cue.duration > 0);
	}
	const captions: CaptionChunk[] = [];
	let globalEndTime = 0;

	for (const segment of segments) {
		const words = segment.text.trim().split(/\s+/);
		if (words.length === 0 || (words.length === 1 && words[0] === "")) continue;

		const segmentDuration = segment.end - segment.start;
		const wordsPerSecond = words.length / segmentDuration;

		const chunks: string[] = [];
		for (let i = 0; i < words.length; i += wordsPerChunk) {
			chunks.push(words.slice(i, i + wordsPerChunk).join(" "));
		}

		let chunkStartTime = segment.start;
		for (const chunk of chunks) {
			const chunkWords = chunk.split(/\s+/).length;
			const chunkDuration = Math.max(minDuration, chunkWords / wordsPerSecond);
			const adjustedStartTime = Math.max(chunkStartTime, globalEndTime);

			captions.push({
				text: chunk,
				startTime: adjustedStartTime,
				duration: chunkDuration,
			});

			globalEndTime = adjustedStartTime + chunkDuration;
			chunkStartTime += chunkDuration;
		}
	}

	return captions;
}
