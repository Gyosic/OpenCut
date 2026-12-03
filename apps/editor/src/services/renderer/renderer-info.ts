/**
 * Which rendering path the editor uses (T6.6, D-046), for the user notice
 * and support. wgpu picks WebGPU when the browser gives an adapter and
 * WebGL2 otherwise; without either the Canvas 2D fallback draws frames.
 */
export type RendererBackend = "webgpu" | "webgl2" | "canvas2d";

export type RendererInfo = {
	backend: RendererBackend;
	/** A software rasterizer (SwiftShader, llvmpipe, WARP): works, but slow. */
	software: boolean;
	/** GPU / driver description when the browser exposes it. */
	description: string | null;
};

const SOFTWARE =
	/swiftshader|llvmpipe|softpipe|software|basic render|warp|lavapipe/i;

export function isSoftwareRenderer(description: string | null): boolean {
	return Boolean(description && SOFTWARE.test(description));
}

/**
 * Classifies the compositor canvas once the GPU compositor has a context.
 * getContext with the type a canvas already has returns that context, a
 * different type returns null, so this never creates a context.
 */
export function backendOfCanvas(
	canvas: { getContext(type: string): unknown } | null,
): RendererBackend {
	if (!canvas) return "canvas2d";
	if (canvas.getContext("webgpu")) return "webgpu";
	if (canvas.getContext("webgl2")) return "webgl2";
	return "canvas2d";
}

/** Description of the GPU behind WebGL2, or null when hidden/unavailable. */
export function webglDescription(): string | null {
	if (typeof document === "undefined") return null;
	try {
		const gl = document
			.createElement("canvas")
			.getContext("webgl2") as WebGL2RenderingContext | null;
		if (!gl) return null;
		const debug = gl.getExtension("WEBGL_debug_renderer_info");
		const value = gl.getParameter(
			debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER,
		);
		gl.getExtension("WEBGL_lose_context")?.loseContext();
		return typeof value === "string" ? value : null;
	} catch {
		return null;
	}
}

declare global {
	interface Window {
		/** Read by support/diagnostics; console output is stripped in builds. */
		__opencutRenderer?: RendererInfo;
	}
}
