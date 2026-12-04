import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { AgentToolError, createDefaultAgentToolRegistry } from "@/agent";
import type { SourceTranscript } from "./source";
import {
	mapSourceTranscript,
	type MappedTranscriptWord,
} from "./source-mapping";

/** Consecutive selected source words include the pauses between them. */
export function transcriptDeletionRanges({
	words,
	elementId,
	wordIndexes,
}: {
	words: MappedTranscriptWord[];
	elementId: string;
	wordIndexes: number[];
}): Array<{ start: number; end: number }> {
	const selected = new Set(wordIndexes);
	if (
		!selected.size ||
		[...selected].some((index) => !Number.isInteger(index) || index < 0)
	)
		throw new AgentToolError({
			code: "INVALID_INPUT",
			message: "Select transcript words first",
		});
	const matches = words
		.filter(
			(word) => word.elementId === elementId && selected.has(word.wordIndex),
		)
		.sort((a, b) => a.wordIndex - b.wordIndex);
	if (matches.length !== selected.size)
		throw new AgentToolError({
			code: "STALE_REVISION",
			message:
				"Selected words no longer match this clip. Select the current clip and words again.",
		});
	const ranges: Array<{ start: number; end: number }> = [];
	let previous = -2;
	for (const word of matches) {
		const last = ranges.at(-1);
		if (last && word.wordIndex === previous + 1)
			last.end = Math.max(last.end, word.end);
		else ranges.push({ start: word.start, end: word.end });
		previous = word.wordIndex;
	}
	return ranges;
}

export function createTranscriptDeletionPlan({
	editor,
	asset,
	transcript,
	elementId,
	wordIndexes,
	title,
	rationale,
}: {
	editor: EditorCore;
	asset: MediaAsset;
	transcript: SourceTranscript;
	elementId: string;
	wordIndexes: number[];
	title: string;
	rationale: string;
}): string {
	if (
		editor.project.getActive().metadata.id !== transcript.projectId ||
		!editor.media
			.getAssets()
			.some((item) => item.id === asset.id && item.file === asset.file)
	)
		throw new AgentToolError({
			code: "NOT_FOUND",
			message: "Source no longer belongs to this project",
		});
	const words = mapSourceTranscript({
		tracks: editor.scenes.getActiveScene().tracks,
		asset,
		transcript,
	});
	const ranges = transcriptDeletionRanges({ words, elementId, wordIndexes });
	if (ranges.length > 50)
		throw new AgentToolError({
			code: "OUT_OF_RANGE",
			message: "Select fewer separate word groups (at most 50)",
		});
	// Rightmost first keeps earlier absolute times valid as gaps close.
	const steps = ranges
		.sort((a, b) => b.start - a.start)
		.map((range) => ({
			tool: "remove_time_range",
			input: { ...range, closeGap: true },
			note: `${range.start.toFixed(3)}–${range.end.toFixed(3)}s`,
		}));
	const result = createDefaultAgentToolRegistry().execute({
		editor,
		call: { name: "create_edit_plan", input: { title, rationale, steps } },
	});
	if (!result.ok) throw new AgentToolError(result.error);
	return (result.output as { planId: string }).planId;
}
