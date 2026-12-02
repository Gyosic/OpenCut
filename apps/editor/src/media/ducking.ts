import type { ElementAnimations } from "@/animation/types";
import { VOLUME_DB_MIN } from "@/timeline/audio-constants";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

/**
 * BGM ducking (T4.5, D-032): lower music clips while someone speaks.
 * The envelope is written as ordinary volume keyframes, so the existing
 * gain path (preview automation and export mixdown) plays it and the user
 * can still edit it by hand.
 */

export interface TimeRange {
	start: number;
	end: number;
}

export const DUCKING_DEFAULTS = {
	duckDb: -12,
	attack: 0.2,
	release: 0.5,
	thresholdDb: -40,
} as const;

/** Sound ranges = complement of silences inside [0, duration]. */
export function soundRanges({
	silences,
	duration,
}: {
	silences: TimeRange[];
	duration: number;
}): TimeRange[] {
	const sorted = [...silences].sort((a, b) => a.start - b.start);
	const ranges: TimeRange[] = [];
	let cursor = 0;
	for (const silence of sorted) {
		if (silence.start > cursor)
			ranges.push({ start: cursor, end: Math.min(silence.start, duration) });
		cursor = Math.max(cursor, silence.end);
	}
	if (cursor < duration) ranges.push({ start: cursor, end: duration });
	return ranges.filter((range) => range.end - range.start > 1e-3);
}

/**
 * Join ranges closer than `gap` seconds, so the music does not pump back up
 * between words.
 */
export function mergeRanges({
	ranges,
	gap,
}: {
	ranges: TimeRange[];
	gap: number;
}): TimeRange[] {
	const sorted = [...ranges].sort((a, b) => a.start - b.start);
	const merged: TimeRange[] = [];
	for (const range of sorted) {
		const last = merged[merged.length - 1];
		if (last && range.start - last.end <= gap)
			last.end = Math.max(last.end, range.end);
		else merged.push({ ...range });
	}
	return merged;
}

/** 0 → 1 reduction amount at time t (timeline seconds). */
function reductionAt({
	t,
	speech,
	attack,
	release,
}: {
	t: number;
	speech: TimeRange[];
	attack: number;
	release: number;
}): number {
	let amount = 0;
	for (const range of speech) {
		let value = 0;
		if (t >= range.start && t <= range.end) value = 1;
		else if (t < range.start && t >= range.start - attack)
			value = attack > 0 ? 1 - (range.start - t) / attack : 1;
		else if (t > range.end && t <= range.end + release)
			value = release > 0 ? 1 - (t - range.end) / release : 1;
		amount = Math.max(amount, value);
	}
	return amount;
}

/**
 * Volume points (clip-local seconds, dB) for one music clip: the base volume
 * outside speech, base + duckDb during speech, linear ramps of `attack`
 * before and `release` after each speech range. Empty when the clip never
 * overlaps speech.
 */
export function duckingPoints({
	speech,
	clipStart,
	clipDuration,
	baseDb,
	duckDb,
	attack,
	release,
}: {
	speech: TimeRange[];
	clipStart: number;
	clipDuration: number;
	baseDb: number;
	duckDb: number;
	attack: number;
	release: number;
}): Array<{ time: number; value: number }> {
	const clipEnd = clipStart + clipDuration;
	const relevant = speech.filter(
		(range) =>
			range.end + release > clipStart && range.start - attack < clipEnd,
	);
	if (relevant.length === 0) return [];
	const times = new Set<number>([clipStart, clipEnd]);
	for (const range of relevant)
		for (const t of [
			range.start - attack,
			range.start,
			range.end,
			range.end + release,
		])
			times.add(Math.min(clipEnd, Math.max(clipStart, t)));
	const low = Math.max(VOLUME_DB_MIN, baseDb + duckDb);
	const points = [...times]
		.sort((a, b) => a - b)
		.map((t) => ({
			time: Math.round((t - clipStart) * 1000) / 1000,
			value:
				Math.round(
					(baseDb +
						(low - baseDb) *
							reductionAt({ t, speech: relevant, attack, release })) *
						100,
				) / 100,
		}));
	// Drop middle points of flat runs.
	return points.filter(
		(point, index) =>
			index === 0 ||
			index === points.length - 1 ||
			!(
				points[index - 1].value === point.value &&
				points[index + 1].value === point.value
			),
	);
}

/**
 * Replace the volume animation of a clip with linear keys at `points`,
 * keeping every other animated property.
 */
export function withVolumeKeys({
	animations,
	points,
	makeId,
}: {
	animations: ElementAnimations | undefined;
	points: Array<{ time: number; value: number }>;
	makeId: () => string;
}): ElementAnimations {
	const bindings = { ...(animations?.bindings ?? {}) };
	const channels = { ...(animations?.channels ?? {}) };
	const previous = bindings.volume;
	if (previous)
		for (const component of previous.components)
			delete channels[component.channelId];
	const channelId = makeId();
	bindings.volume = {
		path: "volume",
		kind: "number",
		components: [{ key: "value", channelId }],
	} as (typeof bindings)[string];
	channels[channelId] = {
		kind: "scalar",
		keys: points.map((point) => ({
			id: makeId(),
			time: Math.round(point.time * TICKS_PER_SECOND) as MediaTime,
			value: point.value,
			segmentToNext: "linear",
			tangentMode: "auto",
		})),
	};
	return { bindings, channels } as ElementAnimations;
}

/**
 * Ranges (seconds) where 20 ms RMS windows exceed `thresholdDb`, with
 * quiet gaps shorter than `minSilence` treated as sound.
 */
export function detectSoundRanges({
	samples,
	sampleRate,
	thresholdDb,
	minSilence = 0.3,
}: {
	samples: Float32Array;
	sampleRate: number;
	thresholdDb: number;
	minSilence?: number;
}): TimeRange[] {
	const window = Math.max(1, Math.round(sampleRate * 0.02));
	const threshold = 10 ** (thresholdDb / 20);
	const raw: TimeRange[] = [];
	for (let start = 0; start < samples.length; start += window) {
		const end = Math.min(samples.length, start + window);
		let sum = 0;
		for (let index = start; index < end; index++)
			sum += samples[index] * samples[index];
		if (Math.sqrt(sum / (end - start)) > threshold) {
			const from = start / sampleRate;
			const to = end / sampleRate;
			const last = raw[raw.length - 1];
			if (last && from - last.end < 1e-9) last.end = to;
			else raw.push({ start: from, end: to });
		}
	}
	return mergeRanges({ ranges: raw, gap: minSilence });
}
