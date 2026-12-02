import type { MediaAnalysis, VisualDescriptionSegment } from "@/project/types";
import { getClipTimeAtSourceTime } from "@/retime/resolve";
import type { SceneTracks } from "@/timeline";
import { mediaTimeToSeconds } from "@/wasm";

/** Bounds for saved analyses (T5.3, D-038); also enforced on backup import. */
export const ANALYSIS_LIMITS = {
	analyses: 100,
	segments: 200,
	text: 300,
	model: 100,
} as const;

/** Shortest caption a description becomes on the timeline, in seconds. */
const MIN_CAPTION = 0.2;

export function analysesForMedia({
	analyses,
	mediaId,
}: {
	analyses: MediaAnalysis[] | undefined;
	mediaId: string;
}): MediaAnalysis[] {
	return (analyses ?? []).filter((analysis) => analysis.mediaId === mediaId);
}

/**
 * Check described spans against the source: sorted, non-overlapping, inside
 * the media duration when known. Returns a problem message or null.
 */
export function segmentProblem({
	segments,
	mediaDuration,
}: {
	segments: VisualDescriptionSegment[];
	mediaDuration?: number;
}): string | null {
	let previousEnd = 0;
	for (const [index, segment] of segments.entries()) {
		if (!segment.text.trim()) return `Segment ${index} has no text`;
		if (!(segment.end > segment.start))
			return `Segment ${index} must end after it starts`;
		if (segment.start < previousEnd - 1e-6)
			return `Segment ${index} starts before the previous one ends; give segments in order without overlap`;
		if (
			mediaDuration !== undefined &&
			Number.isFinite(mediaDuration) &&
			segment.end > mediaDuration + 0.05
		)
			return `Segment ${index} ends at ${segment.end}s, after the source ends (${mediaDuration.toFixed(2)}s)`;
		previousEnd = segment.end;
	}
	return null;
}

export interface DescriptionCaption {
	text: string;
	/** Timeline seconds. */
	startTime: number;
	duration: number;
	segmentIndex: number;
	clipId: string;
}

/**
 * Where saved source descriptions appear on the timeline now: every visible
 * span of every video clip of that media (split, trimmed or retimed clips
 * each get their own part). Overlapping placements keep the earlier caption.
 */
export function mapDescriptionsToTimeline({
	tracks,
	analysis,
	segmentIndexes,
	minConfidence = 0,
}: {
	tracks: SceneTracks;
	analysis: MediaAnalysis;
	segmentIndexes?: number[];
	minConfidence?: number;
}): DescriptionCaption[] {
	const wanted = segmentIndexes ? new Set(segmentIndexes) : null;
	const captions: DescriptionCaption[] = [];
	for (const track of [tracks.main, ...tracks.overlay]) {
		for (const element of track.elements) {
			if (element.type !== "video" || element.mediaId !== analysis.mediaId)
				continue;
			const start = mediaTimeToSeconds({ time: element.startTime });
			const duration = mediaTimeToSeconds({ time: element.duration });
			const sourceIn = mediaTimeToSeconds({ time: element.trimStart });
			const toTimeline = (sourceTime: number) =>
				start +
				getClipTimeAtSourceTime({
					sourceTime: sourceTime - sourceIn,
					retime: element.retime,
				});
			analysis.segments.forEach((segment, segmentIndex) => {
				if (wanted && !wanted.has(segmentIndex)) return;
				if (segment.confidence < minConfidence) return;
				const from = Math.max(start, toTimeline(segment.start));
				const to = Math.min(start + duration, toTimeline(segment.end));
				if (to - from < MIN_CAPTION) return;
				captions.push({
					text: segment.text.trim(),
					startTime: from,
					duration: to - from,
					segmentIndex,
					clipId: element.id,
				});
			});
		}
	}
	captions.sort((a, b) => a.startTime - b.startTime);
	const placed: DescriptionCaption[] = [];
	for (const caption of captions) {
		const last = placed.at(-1);
		const lastEnd = last ? last.startTime + last.duration : 0;
		if (caption.startTime + caption.duration - lastEnd < MIN_CAPTION) continue;
		if (caption.startTime < lastEnd) {
			placed.push({
				...caption,
				duration: caption.startTime + caption.duration - lastEnd,
				startTime: lastEnd,
			});
		} else placed.push(caption);
	}
	return placed;
}
