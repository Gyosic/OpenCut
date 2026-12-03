import { describe, expect, mock, test } from "bun:test";

const uploads: string[] = [];
mock.module("opencut-wasm", () => ({
	getCompositorCanvas: () => ({}),
	getLastFrameProfile: () => [],
	initCompositor: () => {},
	releaseTexture: () => {},
	renderFrame: () => {},
	resizeCompositor: () => {},
	uploadTexture: ({ id }: { id: string }) => {
		uploads.push(id);
	},
}));

const { wasmCompositor } = await import("../wasm-compositor");

describe("compositor texture cache", () => {
	test("a pooled canvas showing a new frame is uploaded again", () => {
		// Decoders reuse a few canvases; after a seek the same object holds
		// another frame. Identity alone kept the old picture on screen.
		const pooled = new OffscreenCanvas(4, 4);
		const sync = (version?: string) =>
			wasmCompositor.syncTextures([
				{
					kind: "external",
					id: "clip",
					source: pooled,
					width: 4,
					height: 4,
					version,
				},
			]);
		sync("m@0");
		sync("m@0");
		sync("m@115");
		expect(uploads).toEqual(["clip", "clip"]);
		// Sources without a version (still images) keep the identity cache.
		sync();
		sync();
		expect(uploads).toEqual(["clip", "clip", "clip"]);
	});
});
