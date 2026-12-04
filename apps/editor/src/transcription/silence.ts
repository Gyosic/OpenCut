import type { EditorCore } from "@/core";
import { computeRmsBuckets } from "@/media/waveform-summary";
import { extractTimelineAudio } from "@/media/mediabunny";
import { decodeAudioToFloat32 } from "@/media/audio";
import { createDefaultAgentToolRegistry, AgentToolError } from "@/agent";
import { DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "./audio";

export interface SilenceRange {
	start: number;
	end: number;
}
export interface SilenceAnalysis {
	projectId: string;
	sceneId: string;
	revision: number;
	ranges: SilenceRange[];
}

/** 20ms RMS windows, using the same RMS implementation as audio waveforms. */
export async function findSilenceRanges({
	samples,
	sampleRate,
	thresholdDb = -40,
	minSilence = 0.5,
	padding = 0.15,
	signal,
}: {
	samples: Float32Array;
	sampleRate: number;
	thresholdDb?: number;
	minSilence?: number;
	padding?: number;
	signal: AbortSignal;
}): Promise<SilenceRange[]> {
	if (
		!Number.isFinite(sampleRate) ||
		sampleRate <= 0 ||
		!Number.isFinite(thresholdDb) ||
		thresholdDb < -96 ||
		thresholdDb > -1 ||
		!Number.isFinite(minSilence) ||
		minSilence <= 0 ||
		!Number.isFinite(padding) ||
		padding < 0
	)
		throw new Error("Invalid silence settings");
	const window = Math.max(1, Math.round(sampleRate * 0.02));
	const threshold = 10 ** (thresholdDb / 20);
	const ranges: SilenceRange[] = [];
	let silenceStart: number | null = null;
	const record = (end: number) => {
		if (
			silenceStart !== null &&
			(end - silenceStart) / sampleRate >= minSilence
		) {
			const startSeconds =
				silenceStart / sampleRate + (silenceStart === 0 ? 0 : padding);
			const endSeconds =
				end / sampleRate - (end === samples.length ? 0 : padding);
			if (endSeconds > startSeconds)
				ranges.push({ start: startSeconds, end: endSeconds });
		}
		silenceStart = null;
	};
	for (let start = 0; start < samples.length; start += window * 128) {
		if (signal.aborted)
			throw new DOMException("Analysis cancelled", "AbortError");
		const end = Math.min(samples.length, start + window * 128);
		if (!samples.subarray(start, end).every(Number.isFinite))
			throw new Error("Invalid audio samples");
		const buckets = [];
		for (let index = start; index < end; index += window)
			buckets.push({
				bucketStart: index,
				bucketEnd: Math.min(end, index + window),
			});
		const rms = computeRmsBuckets({
			buffer: {
				sampleRate,
				numberOfChannels: 1,
				getChannelData: () => samples,
			},
			buckets,
		});
		buckets.forEach((bucket, index) => {
			if (rms[index] <= threshold) silenceStart ??= bucket.bucketStart;
			else record(bucket.bucketStart);
		});
		// Yield between bounded batches so edits and cancellation remain responsive.
		if (end < samples.length)
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
	}
	if (signal.aborted)
		throw new DOMException("Analysis cancelled", "AbortError");
	record(samples.length);
	return ranges;
}

export async function analyzeTimelineSilence({
	editor,
	signal,
	thresholdDb,
	minSilence,
	padding,
	extractAudio = extractTimelineAudio,
	decode = decodeAudioToFloat32,
}: {
	editor: EditorCore;
	signal: AbortSignal;
	thresholdDb: number;
	minSilence: number;
	padding: number;
	extractAudio?: typeof extractTimelineAudio;
	decode?: typeof decodeAudioToFloat32;
}): Promise<SilenceAnalysis> {
	const projectId = editor.project.getActive().metadata.id;
	const sceneId = editor.scenes.getActiveScene().id;
	const revision = editor.command.getRevision();
	const check = () => {
		if (signal.aborted)
			throw new DOMException("Analysis cancelled", "AbortError");
		if (
			editor.project.getActiveOrNull()?.metadata.id !== projectId ||
			editor.scenes.getActiveSceneOrNull()?.id !== sceneId ||
			editor.command.getRevision() !== revision
		)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message: "Timeline changed during silence analysis. Analyze again.",
			});
	};
	check();
	const audioBlob = await extractAudio({
		tracks: structuredClone(editor.scenes.getActiveScene().tracks),
		mediaAssets: [...editor.media.getAssets()],
		totalDuration: editor.timeline.getTotalDuration(),
	});
	check();
	const { samples, sampleRate } = await decode({
		audioBlob,
		sampleRate: DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
	});
	check();
	const ranges = await findSilenceRanges({
		samples,
		sampleRate,
		signal,
		thresholdDb,
		minSilence,
		padding,
	});
	check();
	return { projectId, sceneId, revision, ranges };
}

export function createSilenceRemovalPlan({
	editor,
	analysis,
	selected,
	title,
	rationale,
}: {
	editor: EditorCore;
	analysis: SilenceAnalysis;
	selected: number[];
	title: string;
	rationale: string;
}): string {
	if (
		editor.project.getActive().metadata.id !== analysis.projectId ||
		editor.scenes.getActiveScene().id !== analysis.sceneId ||
		editor.command.getRevision() !== analysis.revision
	)
		throw new AgentToolError({
			code: "STALE_REVISION",
			message: "Timeline changed. Analyze silence again.",
		});
	if (
		!selected.length ||
		selected.length > 50 ||
		selected.some(
			(index) => !Number.isInteger(index) || !analysis.ranges[index],
		)
	)
		throw new AgentToolError({
			code: "INVALID_INPUT",
			message: "Select 1–50 silence ranges",
		});
	const steps = [...new Set(selected)]
		.map((index) => analysis.ranges[index])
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
