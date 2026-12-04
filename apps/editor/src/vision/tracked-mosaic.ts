import { withScalarKeys } from "@/animation/scalar-keys";
import { buildEffectParamPath } from "@/animation/effect-param-channel";
import type { ElementAnimations } from "@/animation/types";
import { buildDefaultEffectInstance } from "@/effects";
import type { Effect } from "@/effects/types";
import type { Track } from "./types";

/** Region that lies entirely off the right/bottom edge: nothing is blurred. */
const HIDDEN = { x: 100, y: 100, width: 1, height: 1 } as const;
const REGION_KEYS = ["x", "y", "width", "height"] as const;

/**
 * Tracked mosaic (T4.8, D-035): one mosaic effect per track, its region
 * keyframed at every sample (percent of the clip frame, padded around the
 * box). Before the first and after the last sighting the region jumps off
 * the frame with step keys, so nothing is blurred when the subject is gone.
 * Returns the new effects list and animations for one UpdateElementsCommand.
 */
export function trackedMosaicPatch({
	effects,
	animations,
	tracks,
	clipDuration,
	padding = 0.2,
	blockSize = 24,
	shape = "ellipse",
	makeId,
}: {
	effects: Effect[] | undefined;
	animations: ElementAnimations | undefined;
	tracks: Track[];
	/** Seconds. */
	clipDuration: number;
	padding?: number;
	blockSize?: number;
	shape?: "ellipse" | "rectangle";
	makeId: () => string;
}): { effects: Effect[]; animations: ElementAnimations; effectIds: string[] } {
	const nextEffects = [...(effects ?? [])];
	let nextAnimations = animations;
	const effectIds: string[] = [];
	const edge = 1 / 30;
	for (const track of tracks) {
		const instance = buildDefaultEffectInstance({ effectType: "mosaic" });
		const effect: Effect = {
			...instance,
			params: { ...instance.params, blockSize, shape },
		};
		nextEffects.push(effect);
		effectIds.push(effect.id);
		const regions = track.samples.map((sample) => {
			const width = sample.width * (1 + 2 * padding);
			const height = sample.height * (1 + 2 * padding);
			const x = sample.x - sample.width * padding;
			const y = sample.y - sample.height * padding;
			const clampedX = Math.max(0, x);
			const clampedY = Math.max(0, y);
			return {
				time: sample.time,
				x: clampedX * 100,
				y: clampedY * 100,
				width: Math.max(
					1,
					Math.min(1 - clampedX, width - (clampedX - x)) * 100,
				),
				height: Math.max(
					1,
					Math.min(1 - clampedY, height - (clampedY - y)) * 100,
				),
			};
		});
		const first = regions[0];
		const last = regions[regions.length - 1];
		for (const key of REGION_KEYS) {
			const keys: Array<{
				time: number;
				value: number;
				segment?: "step" | "linear";
			}> = [];
			if (first.time > edge)
				keys.push({
					time: Math.max(0, first.time - edge),
					value: HIDDEN[key],
					segment: "step",
				});
			regions.forEach((region, index) => {
				keys.push({
					time: region.time,
					value: Math.round(region[key] * 100) / 100,
					segment: index === regions.length - 1 ? "step" : "linear",
				});
			});
			if (last.time + edge < clipDuration)
				keys.push({
					time: last.time + edge,
					value: HIDDEN[key],
					segment: "step",
				});
			nextAnimations = withScalarKeys({
				animations: nextAnimations,
				path: buildEffectParamPath({ effectId: effect.id, paramKey: key }),
				keys,
				makeId,
			});
		}
	}
	return {
		effects: nextEffects,
		animations: nextAnimations ?? { bindings: {}, channels: {} },
		effectIds,
	};
}
