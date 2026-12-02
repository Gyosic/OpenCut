import type { EffectDefinition } from "@/effects/types";
import type { ParamDefinition, ParamValues } from "@/params";
import { clampParam, getScratchContext } from "./canvas-scratch";

/** CSS filter string for the colour correction params (identity → "none"). */
export function colorCorrectionFilter({
	effectParams,
}: {
	effectParams: ParamValues;
}): string {
	const brightness = clampParam(effectParams.brightness, -100, 100, 0);
	const contrast = clampParam(effectParams.contrast, -100, 100, 0);
	const saturation = clampParam(effectParams.saturation, -100, 100, 0);
	const hue = clampParam(effectParams.hue, -180, 180, 0);
	const parts: string[] = [];
	if (brightness !== 0) parts.push(`brightness(${1 + brightness / 100})`);
	if (contrast !== 0) parts.push(`contrast(${1 + contrast / 100})`);
	if (saturation !== 0) parts.push(`saturate(${1 + saturation / 100})`);
	if (hue !== 0) parts.push(`hue-rotate(${hue}deg)`);
	return parts.length > 0 ? parts.join(" ") : "none";
}

function slider({
	key,
	label,
	shortLabel,
	range = 100,
}: {
	key: string;
	label: string;
	shortLabel: string;
	range?: number;
}): ParamDefinition {
	return {
		key,
		label,
		type: "number",
		default: 0,
		min: -range,
		max: range,
		step: 1,
		shortLabel,
	};
}

/**
 * Colour correction (T4.3, D-029): brightness, contrast, saturation and hue
 * through the Canvas 2D CSS filter, the same in preview and export.
 * 0 is unchanged; -100 brightness is black, -100 saturation is greyscale.
 */
export const colorCorrectionEffectDefinition: EffectDefinition = {
	type: "color-correction",
	name: "Color correction",
	keywords: [
		"color",
		"colour",
		"brightness",
		"contrast",
		"saturation",
		"hue",
		"grade",
		"색 보정",
		"밝기",
		"대비",
		"채도",
	],
	params: [
		slider({ key: "brightness", label: "Brightness", shortLabel: "B" }),
		slider({ key: "contrast", label: "Contrast", shortLabel: "C" }),
		slider({ key: "saturation", label: "Saturation", shortLabel: "S" }),
		slider({ key: "hue", label: "Hue", shortLabel: "H", range: 180 }),
	],
	renderer: {
		passes: [],
		canvas: {
			apply({ ctx, width, height, effectParams }) {
				const filter = colorCorrectionFilter({ effectParams });
				if (filter === "none") return;
				const copy = getScratchContext({ width, height });
				copy.drawImage(ctx.canvas, 0, 0);
				ctx.save();
				ctx.setTransform(1, 0, 0, 1, 0, 0);
				ctx.globalCompositeOperation = "copy";
				ctx.filter = filter;
				ctx.drawImage(copy.canvas, 0, 0);
				ctx.restore();
			},
		},
	},
};
