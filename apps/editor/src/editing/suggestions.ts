import { mapDescriptionsToTimeline } from "@/project/analyses";
import type { MediaAnalysis } from "@/project/types";
import type { SceneTracks } from "@/timeline";

/**
 * Edit suggestions (T5.4, D-039): reviewable timeline spans with the
 * evidence that produced them. Nothing here edits; plans do.
 */
export type SuggestionKind = "silence" | "filler" | "repeat" | "highlight";

export interface EditSuggestion {
	id: string;
	kind: SuggestionKind;
	/** remove = cut it out; keep = a highlight to keep when trimming down. */
	action: "remove" | "keep";
	/** Timeline seconds. */
	start: number;
	end: number;
	reason: string;
	/** 0–1, how strongly the evidence supports the suggestion. */
	score: number;
}

export interface TimelineWord {
	text: string;
	/** Timeline seconds. */
	start: number;
	end: number;
	elementId: string;
}

export interface TimeRange {
	start: number;
	end: number;
}

/** Vocalised hesitations only; real words such as "like" or "그" stay. */
const FILLERS = new Set([
	"um",
	"umm",
	"uh",
	"uhh",
	"uhm",
	"erm",
	"er",
	"hmm",
	"mm",
	"음",
	"음음",
	"어",
	"으",
	"엄",
	"흠",
]);

/** Joined words closer than this count as one span. */
const JOIN_GAP = 0.15;
const MIN_SPAN = 0.05;

export function normalizeWord(text: string): string {
	return text
		.toLowerCase()
		.replace(/[\p{P}\p{S}]/gu, "")
		.trim();
}

/** Merge overlapping or nearly touching ranges (sorted output). */
export function mergeRanges({
	ranges,
	gap = 0,
}: {
	ranges: TimeRange[];
	gap?: number;
}): TimeRange[] {
	const sorted = ranges
		.filter((range) => range.end - range.start > 0)
		.sort((a, b) => a.start - b.start);
	const merged: TimeRange[] = [];
	for (const range of sorted) {
		const last = merged.at(-1);
		if (last && range.start <= last.end + gap)
			last.end = Math.max(last.end, range.end);
		else merged.push({ ...range });
	}
	return merged;
}

/** Hesitation words, merged when they follow each other on the same clip. */
export function fillerSuggestions({
	words,
}: {
	words: TimelineWord[];
}): Omit<EditSuggestion, "id">[] {
	const spans: Array<TimeRange & { words: string[]; elementId: string }> = [];
	for (const word of words) {
		if (!FILLERS.has(normalizeWord(word.text))) continue;
		const last = spans.at(-1);
		if (
			last &&
			last.elementId === word.elementId &&
			word.start <= last.end + JOIN_GAP
		) {
			last.end = Math.max(last.end, word.end);
			last.words.push(word.text.trim());
		} else
			spans.push({
				start: word.start,
				end: word.end,
				words: [word.text.trim()],
				elementId: word.elementId,
			});
	}
	return spans
		.filter((span) => span.end - span.start >= MIN_SPAN)
		.map((span) => ({
			kind: "filler",
			action: "remove",
			start: span.start,
			end: span.end,
			reason: `Hesitation: "${span.words.join(" ")}"`,
			score: 0.8,
		}));
}

/**
 * A word (or two-word phrase) said twice in a row: suggest removing the first
 * take, up to where the repeat starts, so the sentence still reads.
 */
export function repeatSuggestions({
	words,
	maxGap = 1,
}: {
	words: TimelineWord[];
	maxGap?: number;
}): Omit<EditSuggestion, "id">[] {
	const suggestions: Omit<EditSuggestion, "id">[] = [];
	const norm = words.map((word) => normalizeWord(word.text));
	let index = 0;
	while (index < words.length) {
		let matched = 0;
		for (const size of [2, 1]) {
			const first = words.slice(index, index + size);
			const second = words.slice(index + size, index + size * 2);
			if (second.length < size) continue;
			const same = first.every(
				(word, offset) =>
					norm[index + offset] !== "" &&
					!FILLERS.has(norm[index + offset]) &&
					norm[index + offset] === norm[index + size + offset] &&
					word.elementId === second[offset].elementId,
			);
			if (same && second[0].start - first[size - 1].end <= maxGap) {
				matched = size;
				break;
			}
		}
		if (matched) {
			const first = words.slice(index, index + matched);
			const repeat = words[index + matched];
			suggestions.push({
				kind: "repeat",
				action: "remove",
				start: first[0].start,
				end: repeat.start,
				reason: `Repeated: "${first.map((word) => word.text.trim()).join(" ")}"`,
				score: matched === 2 ? 0.75 : 0.6,
			});
			index += matched;
		} else index++;
	}
	return suggestions.filter((item) => item.end - item.start >= MIN_SPAN);
}

/** Query words, lowercased; short words and duplicates dropped. */
export function queryTerms(query: string): string[] {
	return [
		...new Set(
			query
				.toLowerCase()
				.split(/[\s,.;:!?"'()]+/)
				.map((term) => term.trim())
				.filter((term) => term.length >= 2),
		),
	];
}

/** Saved visual description spans that mention the query (T5.3 evidence). */
export function highlightSuggestions({
	tracks,
	analyses,
	query,
}: {
	tracks: SceneTracks;
	analyses: MediaAnalysis[];
	query: string;
}): Omit<EditSuggestion, "id">[] {
	const terms = queryTerms(query);
	if (terms.length === 0) return [];
	const suggestions: Omit<EditSuggestion, "id">[] = [];
	for (const analysis of analyses) {
		for (const caption of mapDescriptionsToTimeline({ tracks, analysis })) {
			const text = caption.text.toLowerCase();
			const hits = terms.filter((term) => text.includes(term));
			if (hits.length === 0) continue;
			const segment = analysis.segments[caption.segmentIndex];
			suggestions.push({
				kind: "highlight",
				action: "keep",
				start: caption.startTime,
				end: caption.startTime + caption.duration,
				reason: `Description mentions ${hits.map((hit) => `"${hit}"`).join(", ")}: ${caption.text} (${analysis.model})`,
				score: Math.min(
					1,
					segment.confidence * (0.5 + (0.5 * hits.length) / terms.length),
				),
			});
		}
	}
	return suggestions;
}

/** Everything outside the kept spans, inside [0, duration). */
export function complementRanges({
	keep,
	duration,
	minGap = 0.2,
}: {
	keep: TimeRange[];
	duration: number;
	minGap?: number;
}): TimeRange[] {
	const removals: TimeRange[] = [];
	let cursor = 0;
	for (const range of mergeRanges({ ranges: keep })) {
		if (range.start - cursor >= minGap)
			removals.push({ start: cursor, end: range.start });
		cursor = Math.max(cursor, range.end);
	}
	if (duration - cursor >= minGap)
		removals.push({ start: cursor, end: duration });
	return removals;
}

/** Plan steps that cut the ranges right-to-left so earlier times stay valid. */
export function removalSteps({
	ranges,
	notes,
}: {
	ranges: TimeRange[];
	notes?: (range: TimeRange) => string;
}) {
	return [...ranges]
		.sort((a, b) => b.start - a.start)
		.map((range) => ({
			tool: "remove_time_range",
			input: {
				start: Number(range.start.toFixed(4)),
				end: Number(range.end.toFixed(4)),
				closeGap: true,
			},
			note:
				notes?.(range) ?? `${range.start.toFixed(2)}–${range.end.toFixed(2)}s`,
		}));
}
