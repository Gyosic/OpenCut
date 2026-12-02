import type { TCanvasSize } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline";

/** Vertical short canvas (T5.6, D-041). */
export const SHORT_CANVAS: TCanvasSize = { width: 1080, height: 1920 };

/**
 * cover = fill the frame (crops the sides of landscape media);
 * contain = whole picture, letterboxed (use with a blurred background).
 */
export type ShortFit = "cover" | "contain";

/**
 * How much larger than the renderer's contain fit a source must be drawn to
 * cover the canvas. Media is contain-fitted at scale 1 (renderer/resolve.ts).
 */
export function coverFactor({
	source,
	canvas,
}: {
	source: { width: number; height: number };
	canvas: TCanvasSize;
}): number {
	if (!(source.width > 0 && source.height > 0)) return 1;
	const x = canvas.width / source.width;
	const y = canvas.height / source.height;
	return Math.max(x, y) / Math.min(x, y);
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Patches that keep every visual clip's place and size relative to the frame
 * when the canvas changes from `from` to `to`. Positions are canvas pixels
 * from the centre, so they scale per axis; text and graphics keep the same
 * fraction of the frame width so lines still fit; media keeps its contain
 * fit, or full-frame media covers the frame with `fit: "cover"`.
 */
export function reframePatches({
	tracks,
	from,
	to,
	fit,
	mediaSize,
}: {
	tracks: SceneTracks;
	from: TCanvasSize;
	to: TCanvasSize;
	fit: ShortFit;
	mediaSize: (mediaId: string) => { width: number; height: number } | undefined;
}): Array<{
	trackId: string;
	elementId: string;
	patch: Partial<TimelineElement>;
}> {
	const sx = to.width / from.width;
	const sy = to.height / from.height;
	const updates: Array<{
		trackId: string;
		elementId: string;
		patch: Partial<TimelineElement>;
	}> = [];
	for (const track of [tracks.main, ...tracks.overlay]) {
		for (const element of track.elements) {
			if (!("transform" in element)) continue;
			const { transform } = element;
			const position = {
				x: round(transform.position.x * sx),
				y: round(transform.position.y * sy),
			};
			let scale = 1;
			if (element.type === "video" || element.type === "image") {
				const source = mediaSize(element.mediaId);
				// Only full-frame clips are blown up to cover; picture-in-picture stays.
				const fullFrame =
					Math.abs(transform.scaleX) >= 0.999 &&
					Math.abs(transform.scaleY) >= 0.999;
				if (fit === "cover" && source && fullFrame)
					scale = coverFactor({ source, canvas: to });
			} else if (element.type !== "text") scale = sx;
			const patch: Record<string, unknown> = {
				transform: {
					...transform,
					position,
					scaleX: round(transform.scaleX * scale),
					scaleY: round(transform.scaleY * scale),
				},
			};
			// Text renders at fontSize × canvasHeight / reference (text/primitives.ts):
			// sx / sy keeps it the same fraction of the frame width.
			if (element.type === "text")
				patch.fontSize = round(element.fontSize * (sx / sy));
			updates.push({
				trackId: track.id,
				elementId: element.id,
				patch: patch as Partial<TimelineElement>,
			});
		}
	}
	return updates;
}
