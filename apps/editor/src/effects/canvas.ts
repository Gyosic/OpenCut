import type { ParamValues } from "@/params";
import { effectsRegistry } from "./registry";

/**
 * Run canvas (CPU) effects in order on what is already drawn in `ctx`
 * (D-029). Unknown or GPU-only types are skipped.
 */
export function applyCanvasEffects({
	ctx,
	width,
	height,
	effects,
}: {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	width: number;
	height: number;
	effects: Array<{ type: string; params: ParamValues }>;
}): void {
	for (const effect of effects) {
		if (!effectsRegistry.has(effect.type)) continue;
		const renderer = effectsRegistry.get(effect.type).renderer.canvas;
		renderer?.apply({ ctx, width, height, effectParams: effect.params });
	}
}
