import { describe, expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { buildGaussianBlurPasses } from "@/effects/definitions/blur";
import {
	Canvas2DCompositor,
	fallbackFilter,
} from "@/services/renderer/compositor/canvas2d-compositor";
import type {
	FrameItemDescriptor,
	QuadTransformDescriptor,
} from "@/services/renderer/compositor/types";
import {
	backendOfCanvas,
	isSoftwareRenderer,
} from "@/services/renderer/renderer-info";

type Make = ConstructorParameters<typeof Canvas2DCompositor>[0];
const make = (({ width, height }: { width: number; height: number }) =>
	createCanvas(width, height)) as unknown as Make;

function solid(color: string, width = 10, height = 10) {
	const canvas = createCanvas(width, height);
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, width, height);
	return canvas as unknown as CanvasImageSource;
}

const quad = (
	overrides: Partial<QuadTransformDescriptor> = {},
): QuadTransformDescriptor => ({
	centerX: 50,
	centerY: 50,
	width: 100,
	height: 100,
	rotationDegrees: 0,
	flipX: false,
	flipY: false,
	...overrides,
});

const layer = (
	textureId: string,
	overrides: Partial<Extract<FrameItemDescriptor, { type: "layer" }>> = {},
): FrameItemDescriptor => ({
	type: "layer",
	textureId,
	transform: quad(),
	opacity: 1,
	blendMode: "normal",
	effectPassGroups: [],
	mask: null,
	...overrides,
});

function pixel(compositor: Canvas2DCompositor, x: number, y: number) {
	const canvas = compositor.getCanvas() as unknown as ReturnType<
		typeof createCanvas
	>;
	return [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
}

function setup() {
	const compositor = new Canvas2DCompositor(make);
	compositor.ensureInitialized({ width: 100, height: 100 });
	return compositor;
}

describe("Canvas2DCompositor (T6.6 fallback)", () => {
	test("clears, places quads and applies opacity", () => {
		const compositor = setup();
		compositor.syncTextures([
			{
				kind: "external",
				id: "red",
				source: solid("#ff0000"),
				width: 10,
				height: 10,
			},
			{
				kind: "external",
				id: "blue",
				source: solid("#0000ff"),
				width: 10,
				height: 10,
			},
		]);
		compositor.render({
			width: 100,
			height: 100,
			clear: { color: [0, 0, 0, 1] },
			items: [
				layer("red", { transform: quad({ centerX: 25, width: 50 }) }),
				layer("blue", {
					transform: quad({ centerX: 75, width: 50 }),
					opacity: 0.5,
				}),
			],
		});
		expect(pixel(compositor, 10, 50)).toEqual([255, 0, 0, 255]);
		const blue = pixel(compositor, 90, 50);
		expect(blue[2]).toBeGreaterThan(120);
		expect(blue[2]).toBeLessThan(135);
		expect(blue[0]).toBe(0);
	});

	test("rotation and flips follow the quad", () => {
		const compositor = setup();
		const half = createCanvas(10, 10);
		const ctx = half.getContext("2d");
		ctx.fillStyle = "#ff0000";
		ctx.fillRect(0, 0, 5, 10);
		ctx.fillStyle = "#00ff00";
		ctx.fillRect(5, 0, 5, 10);
		compositor.syncTextures([
			{
				kind: "external",
				id: "half",
				source: half as unknown as CanvasImageSource,
				width: 10,
				height: 10,
			},
		]);
		const render = (transform: QuadTransformDescriptor) => {
			compositor.render({
				width: 100,
				height: 100,
				clear: { color: [0, 0, 0, 1] },
				items: [layer("half", { transform })],
			});
			return pixel(compositor, 10, 50);
		};
		expect(render(quad())).toEqual([255, 0, 0, 255]);
		expect(render(quad({ flipX: true }))).toEqual([0, 255, 0, 255]);
		expect(render(quad({ rotationDegrees: 180 }))).toEqual([0, 255, 0, 255]);
	});

	test("masks cut the layer, inverted masks keep the rest", () => {
		const compositor = setup();
		const mask = createCanvas(100, 100);
		mask.getContext("2d").fillRect(0, 0, 50, 100);
		compositor.syncTextures([
			{
				kind: "external",
				id: "red",
				source: solid("#ff0000"),
				width: 10,
				height: 10,
			},
			{
				kind: "external",
				id: "mask",
				source: mask as unknown as CanvasImageSource,
				width: 100,
				height: 100,
			},
		]);
		const render = (inverted: boolean) => {
			compositor.render({
				width: 100,
				height: 100,
				clear: { color: [0, 0, 0, 1] },
				items: [
					layer("red", { mask: { textureId: "mask", feather: 0, inverted } }),
				],
			});
			return [pixel(compositor, 10, 50)[0], pixel(compositor, 90, 50)[0]];
		};
		expect(render(false)).toEqual([255, 0]);
		expect(render(true)).toEqual([0, 255]);
	});

	test("rendered textures redraw only when their hash changes", () => {
		const compositor = setup();
		let draws = 0;
		const texture = (contentHash: string) => ({
			kind: "rendered" as const,
			id: "text",
			contentHash,
			width: 10,
			height: 10,
			draw: (
				ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
			) => {
				draws++;
				ctx.fillStyle = "#fff";
				ctx.fillRect(0, 0, 10, 10);
			},
		});
		compositor.syncTextures([texture("a")]);
		compositor.syncTextures([texture("a")]);
		compositor.syncTextures([texture("b")]);
		expect(draws).toBe(2);
	});

	test("GPU blur passes become a blur with the same sigma", () => {
		const passes = buildGaussianBlurPasses({ sigmaX: 100, sigmaY: 100 });
		expect(passes.length).toBeGreaterThan(2);
		const { sigma, skipped } = fallbackFilter({ groups: [passes] });
		expect(sigma).toBeCloseTo(100, 5);
		expect(skipped).toBe(0);
		expect(
			fallbackFilter({ groups: [[{ shader: "other", uniforms: {} }]] }),
		).toEqual({ sigma: 0, skipped: 1 });
	});
	// ctx.filter blur is checked in the browser (gpu-fallback.e2e.ts):
	// @napi-rs/canvas ignores filters under bun test.
});

describe("renderer info", () => {
	test("backend from the context a canvas already has", () => {
		const has = (type: string) => ({
			getContext: (asked: string) => (asked === type ? {} : null),
		});
		expect(backendOfCanvas(has("webgpu"))).toBe("webgpu");
		expect(backendOfCanvas(has("webgl2"))).toBe("webgl2");
		expect(backendOfCanvas(has("2d"))).toBe("canvas2d");
		expect(backendOfCanvas(null)).toBe("canvas2d");
	});

	test("software rasterizers are recognised", () => {
		expect(
			isSoftwareRenderer(
				"ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)",
			),
		).toBe(true);
		expect(isSoftwareRenderer("llvmpipe (LLVM 15.0.7, 256 bits)")).toBe(true);
		expect(isSoftwareRenderer("Microsoft Basic Render Driver")).toBe(true);
		expect(
			isSoftwareRenderer("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)"),
		).toBe(false);
		expect(isSoftwareRenderer(null)).toBe(false);
	});
});
