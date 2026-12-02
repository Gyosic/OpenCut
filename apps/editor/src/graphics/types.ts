import type { ParamDefinition, ParamValues } from "@/params";

export const DEFAULT_GRAPHIC_SOURCE_SIZE = 512;

export interface GraphicRenderContext {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	params: ParamValues;
	width: number;
	height: number;
}

export interface GraphicDefinition {
	id: string;
	name: string;
	keywords: string[];
	params: ParamDefinition[];
	render(context: GraphicRenderContext): void;
	/** Square source size in px; defaults to DEFAULT_GRAPHIC_SOURCE_SIZE. */
	sourceSize?: number;
	/** Not offered in the shapes panel (e.g. freehand drawings, T4.2). */
	hiddenFromLibrary?: boolean;
	/**
	 * Visible part of the source as fractions (0–1) of the square, for
	 * preview hit-testing and handles. Defaults to the whole square.
	 */
	contentRect?(params: ParamValues): {
		left: number;
		top: number;
		width: number;
		height: number;
	} | null;
}

export interface GraphicInstance {
	definitionId: string;
	params: ParamValues;
}
