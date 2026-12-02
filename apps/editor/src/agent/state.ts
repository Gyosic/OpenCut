import { FREEHAND_DEFINITION_ID, parseStrokes } from "@/graphics/freehand";
import type { FrameRate } from "opencut-wasm";
import type { EditorCore } from "@/core";
import type { TProject } from "@/project/types";
import {
	isRetimableElement,
	type SceneTracks,
	type TimelineElement,
	type TimelineTrack,
} from "@/timeline";
import { AgentToolError } from "./errors";
import { frameTimeToSeconds } from "./time";

export type TrackRole = "overlay" | "main" | "audio";

export interface LocatedElement {
	track: TimelineTrack;
	role: TrackRole;
	element: TimelineElement;
}

export function requireProject({ editor }: { editor: EditorCore }): TProject {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!project || !scene) {
		throw new AgentToolError({
			code: "NO_PROJECT",
			message: "No project is open",
		});
	}
	return project;
}

export function requireTracks({ editor }: { editor: EditorCore }): SceneTracks {
	requireProject({ editor });
	return editor.scenes.getActiveScene().tracks;
}

export function getProjectFps({ editor }: { editor: EditorCore }): FrameRate {
	return requireProject({ editor }).settings.fps;
}

/** Tracks in display order: overlays (top→bottom), main, audio. */
export function listTracks({
	tracks,
}: {
	tracks: SceneTracks;
}): Array<{ track: TimelineTrack; role: TrackRole }> {
	return [
		...tracks.overlay.map((track) => ({ track, role: "overlay" as const })),
		{ track: tracks.main, role: "main" as const },
		...tracks.audio.map((track) => ({ track, role: "audio" as const })),
	];
}

export function findElement({
	tracks,
	clipId,
}: {
	tracks: SceneTracks;
	clipId: string;
}): LocatedElement | null {
	for (const { track, role } of listTracks({ tracks })) {
		const element = track.elements.find((candidate) => candidate.id === clipId);
		if (element) return { track, role, element };
	}
	return null;
}

export function requireElement({
	tracks,
	clipId,
}: {
	tracks: SceneTracks;
	clipId: string;
}): LocatedElement {
	const located = findElement({ tracks, clipId });
	if (!located) {
		throw new AgentToolError({
			code: "NOT_FOUND",
			message: `Clip "${clipId}" does not exist. Call get_timeline for current clip ids.`,
			details: { clipId },
		});
	}
	return located;
}

export function requireTrack({
	tracks,
	trackId,
}: {
	tracks: SceneTracks;
	trackId: string;
}): { track: TimelineTrack; role: TrackRole } {
	const found = listTracks({ tracks }).find(
		({ track }) => track.id === trackId,
	);
	if (!found) {
		throw new AgentToolError({
			code: "NOT_FOUND",
			message: `Track "${trackId}" does not exist. Call get_timeline for current track ids.`,
			details: { trackId },
		});
	}
	return found;
}

export function elementEnd({ element }: { element: TimelineElement }): number {
	return element.startTime + element.duration;
}

/** Compact, model-facing description of a clip. Times are seconds. */
export function describeElement({
	element,
	trackId,
}: {
	element: TimelineElement;
	trackId: string;
}): Record<string, unknown> {
	const base: Record<string, unknown> = {
		id: element.id,
		trackId,
		type: element.type,
		name: element.name,
		start: frameTimeToSeconds({ time: element.startTime }),
		end: frameTimeToSeconds({
			time: (element.startTime + element.duration) as typeof element.startTime,
		}),
		duration: frameTimeToSeconds({ time: element.duration }),
		sourceIn: frameTimeToSeconds({ time: element.trimStart }),
	};

	if ("mediaId" in element) base.mediaId = element.mediaId;
	if (isRetimableElement(element) && element.retime) {
		base.speed = element.retime.rate;
	}
	if ("volume" in element && element.volume !== undefined) {
		base.volumeDb = element.volume;
	}
	if ("fadeIn" in element && element.fadeIn)
		base.fadeIn = frameTimeToSeconds({ time: element.fadeIn });
	if ("fadeOut" in element && element.fadeOut)
		base.fadeOut = frameTimeToSeconds({ time: element.fadeOut });
	if ("muted" in element && element.muted) base.muted = true;
	if ("hidden" in element && element.hidden) base.hidden = true;
	if ("opacity" in element && element.opacity !== 1)
		base.opacity = element.opacity;
	if ("transform" in element) {
		const { position, scaleX, scaleY, rotate } = element.transform;
		const isDefault =
			position.x === 0 &&
			position.y === 0 &&
			scaleX === 1 &&
			scaleY === 1 &&
			rotate === 0;
		if (!isDefault) base.transform = element.transform;
	}
	if (element.type === "graphic") {
		base.shape = element.definitionId;
		if (element.definitionId === FREEHAND_DEFINITION_ID) {
			// Raw stroke data is large and not editable by tools; report a count.
			base.strokes = parseStrokes({ value: element.params.strokes }).length;
		} else {
			base.params = element.params;
		}
	}
	if (element.type === "text") {
		base.text = element.content;
		base.style = {
			fontSize: element.fontSize,
			fontFamily: element.fontFamily,
			color: element.color,
			fontWeight: element.fontWeight,
			background: element.background.enabled ? element.background.color : null,
		};
	}
	if ("transitionIn" in element && element.transitionIn) {
		base.transitionIn = {
			type: element.transitionIn.type,
			duration: frameTimeToSeconds({ time: element.transitionIn.duration }),
		};
	}
	if ("effects" in element && element.effects && element.effects.length > 0) {
		base.effects = element.effects.map((effect) => ({
			type: effect.type,
			enabled: effect.enabled,
			params: effect.params,
		}));
	}
	return base;
}

export function describeTimeline({
	tracks,
}: {
	tracks: SceneTracks;
}): Array<Record<string, unknown>> {
	return listTracks({ tracks }).map(({ track, role }) => ({
		id: track.id,
		role,
		type: track.type,
		name: track.name,
		...("muted" in track && track.muted ? { muted: true } : {}),
		...("hidden" in track && track.hidden ? { hidden: true } : {}),
		clips: [...track.elements]
			.sort((a, b) => a.startTime - b.startTime)
			.map((element) => describeElement({ element, trackId: track.id })),
	}));
}
