import type { BlendMode } from "@/rendering";
import { incrementCounter } from "@/diagnostics/render-perf";
import { GAUSSIAN_BLUR_SHADER } from "@/effects/definitions/blur";
import type { EffectPass } from "@/effects/types";
import type {
	FrameDescriptor,
	FrameItemDescriptor,
	QuadTransformDescriptor,
	TextureUploadDescriptor,
} from "./types";

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

type Entry = {
	source: CanvasImageSource;
	contentHash?: string;
	version?: string;
	width: number;
	height: number;
};

const BLEND: Record<BlendMode, GlobalCompositeOperation> = {
	normal: "source-over",
	darken: "darken",
	multiply: "multiply",
	"color-burn": "color-burn",
	lighten: "lighten",
	screen: "screen",
	"plus-lighter": "lighter",
	"color-dodge": "color-dodge",
	overlay: "overlay",
	"soft-light": "soft-light",
	"hard-light": "hard-light",
	difference: "difference",
	exclusion: "exclusion",
	hue: "hue",
	saturation: "saturation",
	color: "color",
	luminosity: "luminosity",
};

function createCanvas({
	width,
	height,
}: {
	width: number;
	height: number;
}): Canvas {
	if (typeof document !== "undefined") {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		return canvas;
	}
	return new OffscreenCanvas(width, height);
}

function context2d(canvas: Canvas): Ctx2D {
	const ctx = canvas.getContext("2d") as Ctx2D | null;
	if (!ctx) throw new Error("Canvas 2D is not available");
	return ctx;
}

/**
 * Canvas 2D stand-in for GPU effect passes: Gaussian blur passes become a
 * `blur()` filter with the same total sigma (separable passes add in
 * quadrature). Any other shader cannot be drawn and is counted as skipped.
 */
export function fallbackFilter({ groups }: { groups: EffectPass[][] }): {
	sigma: number;
	skipped: number;
} {
	let sumX = 0;
	let sumY = 0;
	let skipped = 0;
	for (const passes of groups) {
		for (const pass of passes) {
			if (pass.shader !== GAUSSIAN_BLUR_SHADER) {
				skipped++;
				continue;
			}
			const sigma = Number(pass.uniforms.u_sigma ?? 0);
			const direction = pass.uniforms.u_direction;
			if (Array.isArray(direction) && direction[1] === 1) sumY += sigma ** 2;
			else sumX += sigma ** 2;
		}
	}
	return { sigma: Math.max(Math.sqrt(sumX), Math.sqrt(sumY)), skipped };
}

/** Draws `source` into the quad (center/size/rotation/flip) on `ctx`. */
export function drawQuad({
	ctx,
	source,
	transform,
	blur = 0,
}: {
	ctx: Ctx2D;
	source: CanvasImageSource;
	transform: QuadTransformDescriptor;
	/** Gaussian sigma in destination pixels. */
	blur?: number;
}) {
	ctx.save();
	if (blur > 0.01) ctx.filter = `blur(${blur}px)`;
	ctx.translate(transform.centerX, transform.centerY);
	ctx.rotate((transform.rotationDegrees * Math.PI) / 180);
	ctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
	ctx.drawImage(
		source,
		-transform.width / 2,
		-transform.height / 2,
		transform.width,
		transform.height,
	);
	ctx.restore();
}

/**
 * Compositor used when the GPU renderer (WebGPU or WebGL2 through wgpu)
 * cannot start (T6.6, D-046). Same frame description as the GPU path:
 * layers with transform, opacity, blend mode and mask are drawn with
 * Canvas 2D. GPU shader effects are skipped and counted, so the editor can
 * say what is missing instead of failing.
 */
export class Canvas2DCompositor {
	constructor(private readonly make: typeof createCanvas = createCanvas) {}

	private canvas: Canvas | null = null;
	private scratch: Canvas | null = null;
	private textures = new Map<string, Entry>();
	private surfaceGeneration = 0;
	private skippedEffects = 0;

	ensureInitialized({ width, height }: { width: number; height: number }) {
		if (!this.canvas) {
			this.canvas = this.make({ width, height });
			return;
		}
		if (this.canvas.width !== width || this.canvas.height !== height) {
			this.canvas.width = width;
			this.canvas.height = height;
		}
	}

	invalidateSurface() {
		this.surfaceGeneration++;
	}

	getSurfaceGeneration(): number {
		return this.surfaceGeneration;
	}

	getCanvas(): HTMLCanvasElement {
		if (!this.canvas) throw new Error("Compositor is not initialized");
		return this.canvas as HTMLCanvasElement;
	}

	/** GPU effects left out since the start (shown to the user). */
	getSkippedEffects(): number {
		return this.skippedEffects;
	}

	syncTextures(textures: TextureUploadDescriptor[]) {
		const nextIds = new Set(textures.map((texture) => texture.id));
		for (const id of this.textures.keys())
			if (!nextIds.has(id)) this.textures.delete(id);
		for (const texture of textures) {
			const previous = this.textures.get(texture.id);
			if (texture.kind === "external") {
				this.textures.set(texture.id, {
					source: texture.source,
					version: texture.version,
					width: texture.width,
					height: texture.height,
				});
				continue;
			}
			if (
				previous?.contentHash === texture.contentHash &&
				previous.width === texture.width &&
				previous.height === texture.height
			) {
				incrementCounter({ name: "textureCacheHit" });
				continue;
			}
			const canvas =
				previous?.contentHash !== undefined &&
				previous.width === texture.width &&
				previous.height === texture.height
					? (previous.source as Canvas)
					: this.make({ width: texture.width, height: texture.height });
			const ctx = context2d(canvas);
			ctx.clearRect(0, 0, texture.width, texture.height);
			texture.draw(ctx);
			this.textures.set(texture.id, {
				source: canvas,
				contentHash: texture.contentHash,
				width: texture.width,
				height: texture.height,
			});
		}
	}

	render(frame: FrameDescriptor) {
		this.ensureInitialized({ width: frame.width, height: frame.height });
		const ctx = context2d(this.canvas as Canvas);
		const [r, g, b, a] = frame.clear.color;
		ctx.save();
		ctx.globalCompositeOperation = "copy";
		ctx.fillStyle = `rgba(${r * 255}, ${g * 255}, ${b * 255}, ${a})`;
		ctx.fillRect(0, 0, frame.width, frame.height);
		ctx.restore();
		for (const item of frame.items) this.drawItem({ ctx, item, frame });
	}

	private drawItem({
		ctx,
		item,
		frame,
	}: {
		ctx: Ctx2D;
		item: FrameItemDescriptor;
		frame: FrameDescriptor;
	}) {
		const { sigma, skipped } = fallbackFilter({
			groups: item.effectPassGroups,
		});
		if (skipped > 0) {
			this.skippedEffects += skipped;
			incrementCounter({ name: "fallback.skippedEffect", by: skipped });
		}
		if (item.type === "sceneEffect") {
			// Blur everything drawn so far.
			if (sigma > 0.01) this.blurCanvas({ ctx, frame, sigma });
			return;
		}
		const texture = this.textures.get(item.textureId);
		if (!texture || item.opacity <= 0) return;
		const mask = item.mask ? this.textures.get(item.mask.textureId) : null;

		let source: CanvasImageSource = texture.source;
		let transform = item.transform;
		// Effect passes are built for the drawn size, so sigma is already in
		// destination pixels (resolve.ts effectWidth).
		let blur = sigma;
		if (item.mask && mask) {
			// Masks are canvas-sized: draw the layer full-frame, then cut it.
			if (
				!this.scratch ||
				this.scratch.width !== frame.width ||
				this.scratch.height !== frame.height
			)
				this.scratch = this.make({
					width: frame.width,
					height: frame.height,
				});
			const scratch = context2d(this.scratch);
			scratch.clearRect(0, 0, frame.width, frame.height);
			drawQuad({ ctx: scratch, source: texture.source, transform, blur });
			blur = 0;
			scratch.save();
			scratch.globalCompositeOperation = item.mask.inverted
				? "destination-out"
				: "destination-in";
			if (item.mask.feather > 0)
				scratch.filter = `blur(${item.mask.feather / 2}px)`;
			scratch.drawImage(mask.source, 0, 0, frame.width, frame.height);
			scratch.restore();
			source = this.scratch;
			transform = {
				centerX: frame.width / 2,
				centerY: frame.height / 2,
				width: frame.width,
				height: frame.height,
				rotationDegrees: 0,
				flipX: false,
				flipY: false,
			};
		}
		ctx.save();
		ctx.globalAlpha = Math.min(1, item.opacity);
		ctx.globalCompositeOperation = BLEND[item.blendMode] ?? "source-over";
		drawQuad({ ctx, source, transform, blur });
		ctx.restore();
	}

	private blurCanvas({
		ctx,
		frame,
		sigma,
	}: {
		ctx: Ctx2D;
		frame: FrameDescriptor;
		sigma: number;
	}) {
		const copy = this.make({ width: frame.width, height: frame.height });
		context2d(copy).drawImage(this.canvas as Canvas, 0, 0);
		ctx.save();
		ctx.globalCompositeOperation = "copy";
		ctx.filter = `blur(${sigma}px)`;
		ctx.drawImage(copy, 0, 0);
		ctx.restore();
	}
}

export const canvas2dCompositor = new Canvas2DCompositor();
