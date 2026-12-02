import { hasKeyframesForPath } from "@/animation/keyframe-query";
import { resolveNumberAtTime } from "@/animation/values";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "./audio-constants";
import type { TimelineElement } from "./types";
import { TICKS_PER_SECOND } from "@/wasm";
const DEFAULT_STEP_SECONDS = 1 / 60;

export type AudioCapableElement = Extract<
	TimelineElement,
	{ type: "audio" | "video" }
>;

export function clampDb(value: number): number {
	if (!Number.isFinite(value)) {
		return 0;
	}

	return Math.min(VOLUME_DB_MAX, Math.max(VOLUME_DB_MIN, value));
}

export function dBToLinear(db: number): number {
	return 10 ** (clampDb(db) / 20);
}

/** Fade lengths in seconds, scaled down together if they overlap. */
export function resolveFadeSeconds({
	element,
}: {
	element: AudioCapableElement;
}): { fadeIn: number; fadeOut: number } {
	const duration = Math.max(0, element.duration / TICKS_PER_SECOND);
	const fadeIn = Math.max(0, (element.fadeIn ?? 0) / TICKS_PER_SECOND) || 0;
	const fadeOut = Math.max(0, (element.fadeOut ?? 0) / TICKS_PER_SECOND) || 0;
	const total = fadeIn + fadeOut;
	if (total <= duration || total === 0) return { fadeIn, fadeOut };
	const scale = duration / total;
	return { fadeIn: fadeIn * scale, fadeOut: fadeOut * scale };
}

/** Linear fade multiplier (0–1) at a clip-local time in seconds. */
export function resolveFadeGain({
	element,
	localTime,
}: {
	element: AudioCapableElement;
	localTime: number;
}): number {
	const { fadeIn, fadeOut } = resolveFadeSeconds({ element });
	const duration = element.duration / TICKS_PER_SECOND;
	let gain = 1;
	if (fadeIn > 0) gain = Math.min(gain, localTime / fadeIn);
	if (fadeOut > 0) gain = Math.min(gain, (duration - localTime) / fadeOut);
	return Math.min(1, Math.max(0, gain));
}

export function hasAudioFades({
	element,
}: {
	element: AudioCapableElement;
}): boolean {
	return (element.fadeIn ?? 0) > 0 || (element.fadeOut ?? 0) > 0;
}

/**
 * Whether the clip's gain changes over time (volume keyframes or fades), so
 * preview and export must follow `resolveEffectiveAudioGain` per moment.
 */
export function hasGainEnvelope({
	element,
}: {
	element: AudioCapableElement;
}): boolean {
	return hasAnimatedVolume({ element }) || hasAudioFades({ element });
}

export function hasAnimatedVolume({
	element,
}: {
	element: AudioCapableElement;
}): boolean {
	return hasKeyframesForPath({
		animations: element.animations,
		propertyPath: "volume",
	});
}

export function resolveEffectiveAudioGain({
	element,
	trackMuted = false,
	localTime,
}: {
	element: AudioCapableElement;
	trackMuted?: boolean;
	localTime: number;
}): number {
	if (trackMuted || element.muted === true) {
		return 0;
	}

	const resolvedDb = resolveNumberAtTime({
		baseValue: element.volume ?? 0,
		animations: element.animations,
		propertyPath: "volume",
		localTime: Math.round(localTime * TICKS_PER_SECOND),
	});

	return dBToLinear(resolvedDb) * resolveFadeGain({ element, localTime });
}

export function buildWaveformGainSamples({
	element,
	count,
}: {
	element: AudioCapableElement;
	count: number;
}): number[] {
	const durationSeconds = element.duration / TICKS_PER_SECOND;
	return Array.from({ length: count }, (_, i) => {
		const localTime = ((i + 0.5) / count) * durationSeconds;
		return resolveEffectiveAudioGain({ element, localTime });
	});
}

export function buildAudioGainAutomation({
	element,
	trackMuted = false,
	fromLocalTime,
	toLocalTime,
	stepSeconds = DEFAULT_STEP_SECONDS,
}: {
	element: AudioCapableElement;
	trackMuted?: boolean;
	fromLocalTime: number;
	toLocalTime: number;
	stepSeconds?: number;
}): Array<{ localTime: number; gain: number }> {
	const startTime = Math.max(0, fromLocalTime);
	const endTime = Math.max(startTime, toLocalTime);
	const safeStep =
		Number.isFinite(stepSeconds) && stepSeconds > 0
			? stepSeconds
			: DEFAULT_STEP_SECONDS;
	const points: Array<{ localTime: number; gain: number }> = [];

	for (let localTime = startTime; localTime < endTime; localTime += safeStep) {
		points.push({
			localTime,
			gain: resolveEffectiveAudioGain({
				element,
				trackMuted,
				localTime,
			}),
		});
	}

	points.push({
		localTime: endTime,
		gain: resolveEffectiveAudioGain({
			element,
			trackMuted,
			localTime: endTime,
		}),
	});

	return points;
}
