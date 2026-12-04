import {
	drawStrokes,
	FREEHAND_DEFINITION_ID,
	FREEHAND_SOURCE_SIZE,
	parseStrokes,
	strokesBounds,
} from "../freehand";
import type { GraphicDefinition } from "../types";

/**
 * Freehand drawing (T4.2, D-031): pen and highlighter strokes drawn on the
 * preview, kept in the hidden `strokes` param. Not in the shapes panel; it
 * is created by the draw tool.
 */
export const freehandGraphicDefinition: GraphicDefinition = {
	id: FREEHAND_DEFINITION_ID,
	name: "Drawing",
	keywords: ["draw", "pen", "highlighter", "freehand", "그리기", "펜"],
	params: [],
	sourceSize: FREEHAND_SOURCE_SIZE,
	hiddenFromLibrary: true,
	contentRect: (params) =>
		strokesBounds({ strokes: parseStrokes({ value: params.strokes }) }),
	render({ ctx, params, width, height }) {
		ctx.clearRect(0, 0, width, height);
		drawStrokes({
			ctx,
			strokes: parseStrokes({ value: params.strokes }),
			size: Math.min(width, height),
		});
	},
};
