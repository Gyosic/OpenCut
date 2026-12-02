import type { ParamDefinition, ParamValues } from "@/params";

export interface Effect {
	id: string;
	type: string;
	params: ParamValues;
	enabled: boolean;
}

export type EffectUniformValue = number | number[];

export interface EffectPass {
	shader: string;
	uniforms: Record<string, EffectUniformValue>;
}

export interface EffectPassTemplate {
	shader: string;
	uniforms(params: {
		effectParams: ParamValues;
		width: number;
		height: number;
	}): Record<string, EffectUniformValue>;
}

/**
 * CPU / Canvas 2D effect (D-029). Rewrites the clip's own pixels in place
 * before the layer is composited, so it needs no GPU shader and looks the same
 * in preview, export and without WebGPU. Only clip effects can use it; the
 * effect-layer path composites on the GPU and cannot read pixels back.
 */
export interface CanvasEffectRenderer {
	apply(params: {
		ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
		width: number;
		height: number;
		effectParams: ParamValues;
	}): void;
}

export interface EffectRendererConfig {
	/** GPU shader passes. Empty for canvas effects. */
	passes: EffectPassTemplate[];
	canvas?: CanvasEffectRenderer;
	buildPasses?: (params: {
		effectParams: ParamValues;
		width: number;
		height: number;
	}) => EffectPass[];
}

export interface EffectDefinition {
	type: string;
	name: string;
	keywords: string[];
	params: ParamDefinition[];
	renderer: EffectRendererConfig;
}
