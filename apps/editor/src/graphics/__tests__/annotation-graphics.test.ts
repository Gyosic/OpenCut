import { afterAll, describe, expect, test } from "bun:test";
import { createCanvas, Path2D as SkiaPath2D } from "@napi-rs/canvas";
import { arrowGraphicDefinition } from "../definitions/arrow";
import { speechBubbleGraphicDefinition } from "../definitions/speech-bubble";
import { resolveGraphicParams } from "..";
import type { GraphicDefinition } from "../types";

const original = (globalThis as { Path2D?: unknown }).Path2D;
afterAll(() => {
	(globalThis as { Path2D?: unknown }).Path2D = original;
});

/** Path2D that throws like Chrome on invalid geometry. */
class StrictPath2D {
	private check(values: number[]) {
		for (const value of values)
			if (!Number.isFinite(value)) throw new RangeError(`non-finite ${value}`);
	}
	moveTo(...values: number[]) {
		this.check(values);
	}
	lineTo(...values: number[]) {
		this.check(values);
	}
	closePath() {}
	addPath() {}
	arc(x: number, y: number, radius: number, ...rest: number[]) {
		this.check([x, y, radius, ...rest]);
		if (radius < 0) throw new RangeError(`negative arc radius ${radius}`);
	}
	ellipse(x: number, y: number, rx: number, ry: number, ...rest: number[]) {
		this.check([x, y, rx, ry, ...rest]);
		if (rx < 0 || ry < 0) throw new RangeError("negative ellipse radius");
	}
	roundRect(x: number, y: number, w: number, h: number, radius: number) {
		this.check([x, y, w, h, radius]);
		if (radius < 0) throw new RangeError(`Radius value ${radius} is negative`);
	}
}

function combinations(definition: GraphicDefinition) {
	let all: Array<Record<string, number | string | boolean>> = [{}];
	for (const param of definition.params) {
		const values =
			param.type === "select"
				? param.options.map((option) => option.value)
				: param.type === "boolean"
					? [true, false]
					: param.type === "number"
						? [param.min ?? 0, param.max ?? 1]
						: [];
		if (values.length === 0) continue;
		all = all.flatMap((combo) =>
			values.map((value) => ({ ...combo, [param.key]: value })),
		);
	}
	return all;
}

describe("annotation graphics render safely at every size (T4.1)", () => {
	for (const definition of [
		arrowGraphicDefinition,
		speechBubbleGraphicDefinition,
	]) {
		test(`${definition.id}: thumbnails to full size, every option`, () => {
			(globalThis as { Path2D?: unknown }).Path2D = StrictPath2D;
			// A context that accepts any call, so only path geometry is checked.
			const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
			const combos = combinations(definition);
			expect(combos.length).toBeGreaterThan(10);
			for (const size of [1, 3, 8, 20, 64, 512]) {
				for (const combo of combos) {
					definition.render({
						ctx: ctx as never,
						params: resolveGraphicParams(definition, combo),
						width: size,
						height: size,
					});
				}
			}
		});
	}

	test("an arrow draws its colour along the centre line and its head at the right", () => {
		(globalThis as { Path2D?: unknown }).Path2D = SkiaPath2D;
		const canvas = createCanvas(512, 512);
		const ctx = canvas.getContext("2d");
		arrowGraphicDefinition.render({
			ctx: ctx as never,
			params: resolveGraphicParams(arrowGraphicDefinition, {
				color: "#00ff00",
			}),
			width: 512,
			height: 512,
		});
		const pixel = (x: number, y: number) =>
			Array.from(ctx.getImageData(x, y, 1, 1).data);
		expect(pixel(256, 256)).toEqual([0, 255, 0, 255]);
		// Head is wider than the shaft near the tip, nothing far off-axis.
		expect(pixel(440, 256 + 20)[3]).toBe(255);
		expect(pixel(256, 256 + 30)[3]).toBe(0);
		expect(pixel(256, 100)[3]).toBe(0);
	});

	test("a speech bubble fills its body and points its tail down-left", () => {
		(globalThis as { Path2D?: unknown }).Path2D = SkiaPath2D;
		const canvas = createCanvas(512, 512);
		const ctx = canvas.getContext("2d");
		speechBubbleGraphicDefinition.render({
			ctx: ctx as never,
			params: resolveGraphicParams(speechBubbleGraphicDefinition, {
				fill: "#ffcc00",
				strokeWidth: 0,
			}),
			width: 512,
			height: 512,
		});
		const alpha = (x: number, y: number) =>
			ctx.getImageData(x, y, 1, 1).data[3];
		expect(Array.from(ctx.getImageData(256, 200, 1, 1).data)).toEqual([
			255, 204, 0, 255,
		]);
		// Tail below the body on the left, empty below on the right.
		expect(alpha(100, 450)).toBe(255);
		expect(alpha(400, 450)).toBe(0);
	});
});
