import { BaseNode } from "./base-node";
import type { Effect, EffectPass } from "@/effects/types";
import type { Mask } from "@/masks/types";
import type { ParamValues } from "@/params";
import type { OpacityRamp } from "@/timeline/transitions";
import type { BlendMode, Transform } from "@/rendering";
import type { RetimeConfig, VisualElement } from "@/timeline";

export interface VisualNodeParams {
	duration: number;
	timeOffset: number;
	trimStart: number;
	trimEnd: number;
	retime?: RetimeConfig;
	transform: Transform;
	animations?: VisualElement["animations"];
	opacity: number;
	blendMode?: BlendMode;
	effects?: Effect[];
	masks?: Mask[];
	/** Transition opacity ramps in timeline ticks (T4.4, D-030). */
	opacityRamps?: OpacityRamp[];
	/** Clip time from which the source frame is held (crossfade tail). */
	holdFrom?: number;
}

/** A canvas effect to run on the layer's pixels before compositing (D-029). */
export interface ResolvedCanvasEffect {
	type: string;
	params: ParamValues;
}

export interface ResolvedVisualNodeState {
	localTime: number;
	transform: Transform;
	opacity: number;
	effectPasses: EffectPass[][];
	canvasEffects: ResolvedCanvasEffect[];
}

export interface ResolvedVisualSourceNodeState extends ResolvedVisualNodeState {
	source: CanvasImageSource;
	sourceWidth: number;
	sourceHeight: number;
	/**
	 * Identifies the pixels when `source` is a pooled canvas that the decoder
	 * redraws (video frames, D-042): the same object can hold another frame.
	 */
	frameKey?: string;
}

export abstract class VisualNode<
	Params extends VisualNodeParams = VisualNodeParams,
	Resolved extends ResolvedVisualNodeState = ResolvedVisualNodeState,
> extends BaseNode<Params, Resolved> {}
