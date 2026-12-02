import type { EffectDefinition } from "@/effects/types";
import { clampParam, getScratchContext } from "./canvas-scratch";

/** Block size is in pixels of a 1920 px wide frame, so it scales with the clip. */
const REFERENCE_SIZE = 1920;

/**
 * Mosaic / pixelate (T4.3, D-029). Covers the whole clip or a rectangle or
 * ellipse region given in percent of the clip, so faces, plates or screens
 * can be hidden. Region params are keyframable to follow movement by hand.
 */
export const mosaicEffectDefinition: EffectDefinition = {
	type: "mosaic",
	name: "Mosaic",
	keywords: ["mosaic", "pixelate", "censor", "privacy", "모자이크", "픽셀"],
	params: [
		{
			key: "blockSize",
			label: "Block size",
			type: "number",
			default: 24,
			min: 2,
			max: 200,
			step: 1,
			shortLabel: "B",
		},
		{
			key: "shape",
			label: "Region shape",
			type: "select",
			default: "rectangle",
			options: [
				{ value: "rectangle", label: "Rectangle" },
				{ value: "ellipse", label: "Ellipse" },
			],
		},
		{
			key: "x",
			label: "Region X %",
			type: "number",
			default: 0,
			min: 0,
			max: 100,
			step: 0.5,
			shortLabel: "X",
		},
		{
			key: "y",
			label: "Region Y %",
			type: "number",
			default: 0,
			min: 0,
			max: 100,
			step: 0.5,
			shortLabel: "Y",
		},
		{
			key: "width",
			label: "Region width %",
			type: "number",
			default: 100,
			min: 1,
			max: 100,
			step: 0.5,
			shortLabel: "W",
		},
		{
			key: "height",
			label: "Region height %",
			type: "number",
			default: 100,
			min: 1,
			max: 100,
			step: 0.5,
			shortLabel: "H",
		},
	],
	renderer: {
		passes: [],
		canvas: {
			apply({ ctx, width, height, effectParams }) {
				const block = Math.max(
					1,
					(clampParam(effectParams.blockSize, 2, 200, 24) *
						Math.max(width, height)) /
						REFERENCE_SIZE,
				);
				const x = (clampParam(effectParams.x, 0, 100, 0) / 100) * width;
				const y = (clampParam(effectParams.y, 0, 100, 0) / 100) * height;
				const w = Math.min(
					width - x,
					(clampParam(effectParams.width, 1, 100, 100) / 100) * width,
				);
				const h = Math.min(
					height - y,
					(clampParam(effectParams.height, 1, 100, 100) / 100) * height,
				);
				if (w < 1 || h < 1) return;
				// Blocks line up with the whole frame, not the region, so a moving
				// region does not make the pattern swim.
				const cols = Math.max(1, Math.ceil(width / block));
				const rows = Math.max(1, Math.ceil(height / block));
				const small = getScratchContext({ width: cols, height: rows });
				small.imageSmoothingEnabled = true;
				small.imageSmoothingQuality = "medium";
				// Average each block by drawing the frame at one pixel per block
				// (the edge blocks only cover what is left of the frame).
				small.drawImage(
					ctx.canvas,
					0,
					0,
					cols * block,
					rows * block,
					0,
					0,
					cols,
					rows,
				);

				ctx.save();
				ctx.beginPath();
				if (effectParams.shape === "ellipse") {
					ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
				} else {
					ctx.rect(x, y, w, h);
				}
				ctx.clip();
				ctx.imageSmoothingEnabled = false;
				ctx.globalCompositeOperation = "copy";
				ctx.drawImage(
					small.canvas,
					0,
					0,
					cols,
					rows,
					0,
					0,
					cols * block,
					rows * block,
				);
				ctx.restore();
			},
		},
	},
};
