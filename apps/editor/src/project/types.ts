import type { FrameRate } from "opencut-wasm";
import type { TScene } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

export type TBackground =
	| {
			type: "color";
			color: string;
	  }
	| {
			type: "blur";
			blurIntensity: number;
	  };

export interface TCanvasSize {
	width: number;
	height: number;
}

export interface TProjectMetadata {
	id: string;
	name: string;
	thumbnail?: string;
	duration: MediaTime;
	createdAt: Date;
	updatedAt: Date;
}

export interface TProjectSettings {
	fps: FrameRate;
	canvasSize: TCanvasSize;
	canvasSizeMode?: "preset" | "custom";
	lastCustomCanvasSize?: TCanvasSize | null;
	originalCanvasSize?: TCanvasSize | null;
	background: TBackground;
}

export interface TTimelineViewState {
	zoomLevel: number;
	scrollLeft: number;
	playheadTime: MediaTime;
}

/** One described span of a source file (T5.3, D-038). Times are source seconds. */
export interface VisualDescriptionSegment {
	start: number;
	end: number;
	text: string;
	/** Model's own 0–1 estimate; not calibrated. */
	confidence: number;
}

/** Saved visual content analysis of one media file (T5.3, D-038). */
export interface MediaAnalysis {
	id: string;
	mediaId: string;
	kind: "visual-description";
	/** Format version of this record. */
	schemaVersion: 1;
	/** Who wrote it: the AI client (self-reported model name) or a person. */
	origin: "ai" | "user";
	model: string;
	createdAt: string;
	/** Scene analysis the description was based on, for provenance. */
	sceneJobId?: string;
	language?: string;
	segments: VisualDescriptionSegment[];
}

export interface TProject {
	metadata: TProjectMetadata;
	scenes: TScene[];
	currentSceneId: string;
	settings: TProjectSettings;
	version: number;
	timelineViewState?: TTimelineViewState;
	/** Saved content analyses (v29+). */
	analyses?: MediaAnalysis[];
}

export type TProjectSortKey = "createdAt" | "updatedAt" | "name" | "duration";
export type TSortOrder = "asc" | "desc";
export type TProjectSortOption = `${TProjectSortKey}-${TSortOrder}`;
