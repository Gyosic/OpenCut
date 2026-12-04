/**
 * Bun test preload: Bun has no Canvas API. Text measurement (text masks,
 * captions layout) needs a 2D context, so provide `OffscreenCanvas` backed by
 * @napi-rs/canvas (Skia). Only installed when the runtime lacks one.
 */
import { type Canvas, createCanvas } from "@napi-rs/canvas";

if (typeof globalThis.OffscreenCanvas === "undefined") {
	class NodeOffscreenCanvas {
		private readonly canvas: Canvas;
		constructor(width: number, height: number) {
			this.canvas = createCanvas(width, height);
		}
		get width() {
			return this.canvas.width;
		}
		set width(value: number) {
			this.canvas.width = value;
		}
		get height() {
			return this.canvas.height;
		}
		set height(value: number) {
			this.canvas.height = value;
		}
		getContext(type: string) {
			return type === "2d" ? this.canvas.getContext("2d") : null;
		}
	}
	(globalThis as Record<string, unknown>).OffscreenCanvas = NodeOffscreenCanvas;
}
