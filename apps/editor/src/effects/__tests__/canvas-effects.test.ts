import { describe, expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import {
	effectsRegistry,
	isClipOnlyEffect,
	registerDefaultEffects,
	resolveEffectPasses,
} from "..";
import type { ParamValues } from "@/params";
import { buildDefaultParamValues } from "@/params/registry";
import { applyCanvasEffects } from "../canvas";
import { colorCorrectionFilter } from "../definitions/color-correction";

registerDefaultEffects();

/** 200×100 canvas: left half a 1 px checkerboard of red/blue, right half green. */
function scene() {
	const canvas = createCanvas(200, 100);
	const ctx = canvas.getContext("2d");
	for (let y = 0; y < 100; y++)
		for (let x = 0; x < 100; x++) {
			ctx.fillStyle = (x + y) % 2 === 0 ? "#ff0000" : "#0000ff";
			ctx.fillRect(x, y, 1, 1);
		}
	ctx.fillStyle = "#00ff00";
	ctx.fillRect(100, 0, 100, 100);
	return { canvas, ctx };
}

const pixel = (ctx: ReturnType<typeof scene>["ctx"], x: number, y: number) =>
	Array.from(ctx.getImageData(x, y, 1, 1).data);

const params = (
	type: string,
	values: Record<string, number | string | boolean> = {},
): ParamValues => ({
	...buildDefaultParamValues(effectsRegistry.get(type).params),
	...values,
});

describe("canvas effects (T4.3, D-029)", () => {
	test("mosaic and colour correction are clip-only canvas effects with no GPU passes", () => {
		for (const type of ["mosaic", "color-correction"]) {
			const definition = effectsRegistry.get(type);
			expect(isClipOnlyEffect({ definition })).toBe(true);
			expect(
				resolveEffectPasses({
					definition,
					effectParams: params(type),
					width: 100,
					height: 100,
				}),
			).toEqual([]);
		}
		expect(isClipOnlyEffect({ definition: effectsRegistry.get("blur") })).toBe(
			false,
		);
	});

	test("a region mosaic averages blocks inside the region and leaves the rest", () => {
		const { ctx } = scene();
		// blockSize 192 at 1920 reference → 20 px blocks on a 200 px frame.
		applyCanvasEffects({
			ctx: ctx as never,
			width: 200,
			height: 100,
			effects: [
				{
					type: "mosaic",
					params: params("mosaic", { blockSize: 192, width: 30, height: 40 }),
				},
			],
		});
		// Inside the region (x < 60, y < 40): red/blue average to purple.
		const inside = pixel(ctx, 10, 10);
		expect(inside[0]).toBeGreaterThan(100);
		expect(inside[0]).toBeLessThan(155);
		expect(inside[2]).toBeGreaterThan(100);
		expect(inside[2]).toBeLessThan(155);
		// One block is uniform.
		expect(pixel(ctx, 1, 1)).toEqual(pixel(ctx, 18, 18));
		// Outside the region the checkerboard is untouched.
		expect(pixel(ctx, 10, 60)).toEqual([255, 0, 0, 255]);
		expect(pixel(ctx, 11, 60)).toEqual([0, 0, 255, 255]);
		expect(pixel(ctx, 150, 50)).toEqual([0, 255, 0, 255]);
	});

	test("an ellipse mosaic spares the region corners", () => {
		const { ctx } = scene();
		applyCanvasEffects({
			ctx: ctx as never,
			width: 200,
			height: 100,
			effects: [
				{
					type: "mosaic",
					params: params("mosaic", {
						blockSize: 192,
						shape: "ellipse",
						width: 50,
						height: 100,
					}),
				},
			],
		});
		expect(pixel(ctx, 0, 0)).toEqual([255, 0, 0, 255]);
		const centre = pixel(ctx, 50, 50);
		expect(centre[0]).toBeGreaterThan(100);
		expect(centre[2]).toBeGreaterThan(100);
	});

	test("colour correction maps params to CSS filters and changes pixels like Chrome", () => {
		expect(
			colorCorrectionFilter({ effectParams: params("color-correction") }),
		).toBe("none");
		expect(
			colorCorrectionFilter({
				effectParams: {
					brightness: 50,
					contrast: -20,
					saturation: -100,
					hue: 90,
				},
			}),
		).toBe("brightness(1.5) contrast(0.8) saturate(0) hue-rotate(90deg)");

		const { ctx } = scene();
		applyCanvasEffects({
			ctx: ctx as never,
			width: 200,
			height: 100,
			effects: [
				{
					type: "color-correction",
					params: params("color-correction", { saturation: -100 }),
				},
			],
		});
		// Pure green → luminance grey 0.7152 × 255 ≈ 182.
		const grey = pixel(ctx, 150, 50);
		expect(grey[0]).toBe(grey[1]);
		expect(grey[1]).toBe(grey[2]);
		expect(grey[0]).toBeGreaterThan(176);
		expect(grey[0]).toBeLessThan(188);

		const dark = scene();
		applyCanvasEffects({
			ctx: dark.ctx as never,
			width: 200,
			height: 100,
			effects: [
				{
					type: "color-correction",
					params: params("color-correction", { brightness: -100 }),
				},
			],
		});
		expect(pixel(dark.ctx, 150, 50)).toEqual([0, 0, 0, 255]);
	});

	test("effects run in clip order; unknown types are skipped", () => {
		const { ctx } = scene();
		applyCanvasEffects({
			ctx: ctx as never,
			width: 200,
			height: 100,
			effects: [
				{ type: "no-such-effect", params: {} },
				{
					type: "color-correction",
					params: params("color-correction", { saturation: -100 }),
				},
				{ type: "mosaic", params: params("mosaic", { blockSize: 192 }) },
			],
		});
		// Greyscale first, then mosaic: every pixel is grey.
		const value = pixel(ctx, 10, 10);
		expect(value[0]).toBe(value[1]);
		expect(value[1]).toBe(value[2]);
	});
});
