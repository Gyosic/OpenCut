import type {
	AnimationPath,
	ElementAnimations,
	ScalarSegmentType,
} from "@/animation/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

/**
 * Replace the animation of one numeric property path (e.g. "volume" or
 * "effects.<id>.params.x") with the given keys, keeping every other
 * animated property. Times are element-local seconds. Used by generated
 * envelopes such as ducking (T4.5) and tracked regions (T4.8).
 */
export function withScalarKeys({
	animations,
	path,
	keys,
	makeId,
}: {
	animations: ElementAnimations | undefined;
	path: AnimationPath;
	keys: Array<{ time: number; value: number; segment?: ScalarSegmentType }>;
	makeId: () => string;
}): ElementAnimations {
	const bindings = { ...(animations?.bindings ?? {}) };
	const channels = { ...(animations?.channels ?? {}) };
	const previous = bindings[path];
	if (previous)
		for (const component of previous.components)
			delete channels[component.channelId];
	const channelId = makeId();
	bindings[path] = {
		path,
		kind: "number",
		components: [{ key: "value", channelId }],
	} as (typeof bindings)[string];
	channels[channelId] = {
		kind: "scalar",
		keys: keys.map((key) => ({
			id: makeId(),
			time: Math.round(key.time * TICKS_PER_SECOND) as MediaTime,
			value: key.value,
			segmentToNext: key.segment ?? "linear",
			tangentMode: "auto",
		})),
	};
	return { bindings, channels } as ElementAnimations;
}
