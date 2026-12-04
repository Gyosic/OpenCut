/** Shared scratch canvas for canvas effects (one draw at a time, sync). */
let scratch: OffscreenCanvas | HTMLCanvasElement | null = null;

export function getScratchContext({
	width,
	height,
}: {
	width: number;
	height: number;
}): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
	const w = Math.max(1, Math.round(width));
	const h = Math.max(1, Math.round(height));
	if (!scratch) {
		scratch =
			typeof OffscreenCanvas !== "undefined"
				? new OffscreenCanvas(w, h)
				: document.createElement("canvas");
	}
	if (scratch.width !== w || scratch.height !== h) {
		scratch.width = w;
		scratch.height = h;
	}
	const ctx = scratch.getContext("2d") as
		| CanvasRenderingContext2D
		| OffscreenCanvasRenderingContext2D
		| null;
	if (!ctx) throw new Error("No 2D context for canvas effect");
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.globalCompositeOperation = "source-over";
	ctx.filter = "none";
	ctx.clearRect(0, 0, w, h);
	return ctx;
}

export const clampParam = (
	value: unknown,
	min: number,
	max: number,
	fallback: number,
) => {
	const number = Number(value);
	return Number.isFinite(number)
		? Math.min(max, Math.max(min, number))
		: fallback;
};
