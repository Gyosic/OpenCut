import { TICKS_PER_SECOND } from "@/wasm";
import type {
	ImageElement,
	TimelineElement,
	TransitionType,
	VideoElement,
} from "./types";

export const TRANSITION_TYPES: readonly TransitionType[] = ["crossfade", "dip"];
export const DEFAULT_TRANSITION_SECONDS = 0.5;
export const MAX_TRANSITION_SECONDS = 5;

/** Clips meet when one ends within 1 ms of where the next starts. */
const ADJACENT_TOLERANCE = Math.round(TICKS_PER_SECOND / 1000);

/** Opacity multiplier going from `from` to `to` between two timeline times. */
export interface OpacityRamp {
	start: number;
	end: number;
	from: number;
	to: number;
}

/** How a clip's render node changes because of transitions (D-030). */
export interface TransitionRenderAdjustment {
	/** Ticks the clip keeps rendering past its end (crossfade outgoing). */
	extend: number;
	/** Clip time from which the source stops advancing (no handle left). */
	holdFrom?: number;
	ramps: OpacityRamp[];
}

type TransitionMedia = VideoElement | ImageElement;

export function canHaveTransition(
	element: TimelineElement,
): element is TransitionMedia {
	return element.type === "video" || element.type === "image";
}

/** The visible clip on the same track that ends where `element` starts. */
export function findPreviousAdjacent({
	elements,
	element,
}: {
	elements: TimelineElement[];
	element: TimelineElement;
}): TransitionMedia | null {
	let best: TransitionMedia | null = null;
	for (const candidate of elements) {
		if (candidate.id === element.id || !canHaveTransition(candidate)) continue;
		if (candidate.hidden) continue;
		const end = candidate.startTime + candidate.duration;
		if (Math.abs(end - element.startTime) > ADJACENT_TOLERANCE) continue;
		if (candidate.startTime >= element.startTime) continue;
		if (!best || candidate.startTime > best.startTime) best = candidate;
	}
	return best;
}

/** Transition length after clamping to what both clips can carry. */
export function effectiveTransitionDuration({
	element,
	previous,
}: {
	element: TransitionMedia;
	previous: TransitionMedia | null;
}): number {
	const transition = element.transitionIn;
	if (!transition || transition.duration <= 0) return 0;
	let duration = Math.min(transition.duration, element.duration);
	if (previous && transition.type === "dip") {
		// The dip takes half from each side.
		duration = Math.min(duration, previous.duration * 2);
	}
	return Math.max(0, duration);
}

function adjustment(
	map: Map<string, TransitionRenderAdjustment>,
	id: string,
): TransitionRenderAdjustment {
	let value = map.get(id);
	if (!value) {
		value = { extend: 0, ramps: [] };
		map.set(id, value);
	}
	return value;
}

/**
 * Render adjustments for one track's clips (D-030):
 * - crossfade: the outgoing clip keeps rendering for `d` past the cut
 *   (using trimmed-off source when there is enough, otherwise holding its
 *   last frame) while the incoming clip fades 0 → 1 over its first `d` on top.
 * - dip: the outgoing clip fades 1 → 0 over the last d/2, the incoming
 *   clip 0 → 1 over its first d/2 (through whatever is underneath).
 * Without an adjacent previous clip both become a fade-in.
 * Timing of every clip stays the same.
 */
export function planTrackTransitions({
	elements,
}: {
	elements: TimelineElement[];
}): Map<string, TransitionRenderAdjustment> {
	const plan = new Map<string, TransitionRenderAdjustment>();
	for (const element of elements) {
		if (!canHaveTransition(element) || element.hidden) continue;
		if (!element.transitionIn) continue;
		const previous = findPreviousAdjacent({ elements, element });
		const duration = effectiveTransitionDuration({ element, previous });
		if (duration <= 0) continue;
		const cut = element.startTime;
		const type = element.transitionIn.type;

		if (type === "crossfade" && previous) {
			const outgoing = adjustment(plan, previous.id);
			outgoing.extend = Math.max(outgoing.extend, duration);
			const handle =
				previous.type === "video" && !previous.retime
					? previous.trimEnd
					: previous.type === "image"
						? Number.POSITIVE_INFINITY
						: 0;
			if (handle < duration) outgoing.holdFrom = previous.duration;
			adjustment(plan, element.id).ramps.push({
				start: cut,
				end: cut + duration,
				from: 0,
				to: 1,
			});
			continue;
		}

		const half = previous ? duration / 2 : duration;
		if (previous) {
			adjustment(plan, previous.id).ramps.push({
				start: cut - half,
				end: cut,
				from: 1,
				to: 0,
			});
		}
		adjustment(plan, element.id).ramps.push({
			start: cut,
			end: cut + half,
			from: 0,
			to: 1,
		});
	}
	return plan;
}

/** Product of all ramps at timeline time `time`. */
export function opacityRampFactor({
	ramps,
	time,
}: {
	ramps: OpacityRamp[] | undefined;
	time: number;
}): number {
	let factor = 1;
	for (const ramp of ramps ?? []) {
		const span = ramp.end - ramp.start;
		const t =
			span <= 0
				? time >= ramp.end
					? 1
					: 0
				: Math.min(1, Math.max(0, (time - ramp.start) / span));
		factor *= ramp.from + (ramp.to - ramp.from) * t;
	}
	return factor;
}
