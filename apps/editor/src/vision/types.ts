/** Face / object detection and tracking (T4.8, D-035). */

/** A detection box in fractions (0–1) of the frame, top-left origin. */
export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface Detection extends Box {
	label: string;
	score: number;
}

export type DetectorKind = "face" | "object";

/** One sampled frame: clip-local seconds and what was found. */
export interface FrameDetections {
	time: number;
	detections: Detection[];
}

export interface Track {
	id: number;
	label: string;
	/** Mean detection score. */
	score: number;
	/** Box per sampled time where the object was seen (clip-local s). */
	samples: Array<{ time: number } & Box>;
}
