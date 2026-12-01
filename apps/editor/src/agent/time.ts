import type { FrameRate } from "opencut-wasm";
import {
	type MediaTime,
	mediaTimeFromSeconds,
	mediaTimeToSeconds,
	roundFrameTime,
} from "@/wasm";
import { AgentToolError } from "./errors";

/**
 * Agent tools speak seconds (D-008); the timeline stores integer ticks.
 * Convert and snap to the project frame grid so AI edits land on the same
 * frame boundaries as manual edits.
 */
export function secondsToFrameTime({
	seconds,
	fps,
	field,
}: {
	seconds: number;
	fps: FrameRate;
	field: string;
}): MediaTime {
	if (!Number.isFinite(seconds) || seconds < 0) {
		throw new AgentToolError({
			code: "OUT_OF_RANGE",
			message: `${field} must be a finite, non-negative number of seconds`,
			details: { field, value: seconds },
		});
	}
	const time = mediaTimeFromSeconds({ seconds });
	return roundFrameTime({ time, fps });
}

/** Seconds rounded to milliseconds: precise enough for frames, compact for LLM context. */
export function frameTimeToSeconds({ time }: { time: MediaTime }): number {
	return Math.round(mediaTimeToSeconds({ time }) * 1000) / 1000;
}
