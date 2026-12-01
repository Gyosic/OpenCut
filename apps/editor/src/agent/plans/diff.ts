import { calculateTotalDuration } from "@/timeline";
import type { EditorCore } from "@/core";
import { describeTimeline, requireTracks } from "../state";
import { frameTimeToSeconds } from "../time";

export interface TimelineSnapshot {
	durationSeconds: number;
	clips: Map<string, Record<string, unknown>>;
}

export interface ClipSummary {
	id: string;
	trackId: string;
	type: string;
	name?: string;
	start: number;
	end: number;
	text?: string;
}

export interface TimelineDiff {
	durationBefore: number;
	durationAfter: number;
	added: ClipSummary[];
	removed: ClipSummary[];
	changed: Array<{
		id: string;
		type: string;
		/** Only the fields that changed. */
		before: Record<string, unknown>;
		after: Record<string, unknown>;
	}>;
}

export function snapshotTimeline({
	editor,
}: {
	editor: EditorCore;
}): TimelineSnapshot {
	const tracks = requireTracks({ editor });
	const clips = new Map<string, Record<string, unknown>>();
	for (const track of describeTimeline({ tracks })) {
		for (const clip of track.clips as Array<Record<string, unknown>>) {
			clips.set(String(clip.id), clip);
		}
	}
	return {
		durationSeconds: frameTimeToSeconds({
			time: calculateTotalDuration({ tracks }),
		}),
		clips,
	};
}

function summarize(clip: Record<string, unknown>): ClipSummary {
	return {
		id: String(clip.id),
		trackId: String(clip.trackId),
		type: String(clip.type),
		...(typeof clip.name === "string" ? { name: clip.name } : {}),
		start: Number(clip.start),
		end: Number(clip.end),
		...(typeof clip.text === "string" ? { text: clip.text } : {}),
	};
}

/** What an edit would change, clip by clip (by id). */
export function diffTimelines({
	before,
	after,
}: {
	before: TimelineSnapshot;
	after: TimelineSnapshot;
}): TimelineDiff {
	const diff: TimelineDiff = {
		durationBefore: before.durationSeconds,
		durationAfter: after.durationSeconds,
		added: [],
		removed: [],
		changed: [],
	};
	for (const [id, clip] of before.clips) {
		const next = after.clips.get(id);
		if (!next) {
			diff.removed.push(summarize(clip));
			continue;
		}
		const changedBefore: Record<string, unknown> = {};
		const changedAfter: Record<string, unknown> = {};
		for (const key of new Set([...Object.keys(clip), ...Object.keys(next)])) {
			if (JSON.stringify(clip[key]) !== JSON.stringify(next[key])) {
				changedBefore[key] = clip[key];
				changedAfter[key] = next[key];
			}
		}
		if (Object.keys(changedAfter).length > 0) {
			diff.changed.push({
				id,
				type: String(clip.type),
				before: changedBefore,
				after: changedAfter,
			});
		}
	}
	for (const [id, clip] of after.clips) {
		if (!before.clips.has(id)) diff.added.push(summarize(clip));
	}
	return diff;
}
