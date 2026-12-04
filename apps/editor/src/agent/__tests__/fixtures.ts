import { EditorCore } from "@/core";
import { DEFAULT_FPS } from "@/fps/defaults";
import type { TProject } from "@/project/types";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import type {
	AudioElement,
	SceneTracks,
	TextElement,
	TimelineElement,
	TScene,
	VideoElement,
} from "@/timeline";
import { type MediaTime, mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";

export const t = (seconds: number): MediaTime =>
	mediaTimeFromSeconds({ seconds });

const transform = { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 };

export function videoClip({
	id,
	start,
	duration,
	sourceIn = 0,
}: {
	id: string;
	start: number;
	duration: number;
	sourceIn?: number;
}): VideoElement {
	return {
		id,
		name: id,
		type: "video",
		mediaId: "media-video",
		startTime: t(start),
		duration: t(duration),
		trimStart: t(sourceIn),
		trimEnd: ZERO_MEDIA_TIME,
		sourceDuration: t(sourceIn + duration),
		transform,
		opacity: 1,
	};
}

export function audioClip({
	id,
	start,
	duration,
}: {
	id: string;
	start: number;
	duration: number;
}): AudioElement {
	return {
		id,
		name: id,
		type: "audio",
		sourceType: "upload",
		mediaId: "media-audio",
		startTime: t(start),
		duration: t(duration),
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		sourceDuration: t(duration),
		volume: 1,
	};
}

export function textClip({
	id,
	start,
	duration,
	content,
}: {
	id: string;
	start: number;
	duration: number;
	content: string;
}): TextElement {
	return {
		id,
		name: id,
		type: "text",
		content,
		startTime: t(start),
		duration: t(duration),
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		fontSize: 48,
		fontFamily: "Inter",
		color: "#ffffff",
		background: { enabled: false, color: "#000000" },
		textAlign: "center",
		fontWeight: "normal",
		fontStyle: "normal",
		textDecoration: "none",
		transform,
		opacity: 1,
	};
}

/**
 * Fresh headless EditorCore with one project and the given tracks. Uses the
 * real managers and commands; only persistence (IndexedDB) is switched off.
 */
export function setupEditor({
	main = [],
	audio = [],
	text = [],
}: {
	main?: VideoElement[];
	audio?: AudioElement[][];
	text?: TextElement[][];
} = {}): EditorCore {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();

	const tracks: SceneTracks = {
		overlay: text.map((elements, index) => ({
			id: `text-${index}`,
			name: `Text ${index}`,
			type: "text" as const,
			elements,
			hidden: false,
		})),
		main: {
			id: "main",
			name: "Main Track",
			type: "video",
			elements: main,
			muted: false,
			hidden: false,
		},
		audio: audio.map((elements, index) => ({
			id: `audio-${index}`,
			name: `Audio ${index}`,
			type: "audio" as const,
			elements,
			muted: false,
		})),
	};
	const scene: TScene = {
		id: "scene-main",
		name: "Main scene",
		isMain: true,
		tracks,
		bookmarks: [],
		createdAt: new Date(0),
		updatedAt: new Date(0),
	};
	const project: TProject = {
		metadata: {
			id: "project-test",
			name: "Test project",
			duration: ZERO_MEDIA_TIME,
			createdAt: new Date(0),
			updatedAt: new Date(0),
		},
		scenes: [scene],
		currentSceneId: scene.id,
		settings: {
			fps: DEFAULT_FPS,
			canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000000" },
		},
		version: CURRENT_PROJECT_VERSION,
	};
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({
		scenes: project.scenes,
		currentSceneId: scene.id,
	});
	editor.command.clear();
	return editor;
}

export function tracksOf(editor: EditorCore): SceneTracks {
	return editor.scenes.getActiveScene().tracks;
}

/** [startSeconds, endSeconds] pairs of a track's clips, sorted. */
export function spans(elements: TimelineElement[]): Array<[number, number]> {
	const toSeconds = (ticks: number) => Math.round((ticks / t(1)) * 1000) / 1000;
	return [...elements]
		.sort((a, b) => a.startTime - b.startTime)
		.map((element) => [
			toSeconds(element.startTime),
			toSeconds(element.startTime + element.duration),
		]);
}
