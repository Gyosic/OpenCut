import { isGpuAvailable } from "../gpu-renderer";
import {
	backendOfCanvas,
	isSoftwareRenderer,
	type RendererInfo,
	webglDescription,
} from "../renderer-info";
import { canvas2dCompositor } from "./canvas2d-compositor";
import { wasmCompositor } from "./wasm-compositor";

/** GPU (wgpu: WebGPU or WebGL2) when it started, Canvas 2D otherwise (D-046). */
export function activeCompositor() {
	return isGpuAvailable() ? wasmCompositor : canvas2dCompositor;
}

/**
 * The path in use. Initializes the GPU compositor (as the first frame
 * would) so its canvas has a context to classify.
 */
export async function describeRenderer(): Promise<RendererInfo> {
	let backend: RendererInfo["backend"] = "canvas2d";
	if (isGpuAvailable()) {
		try {
			wasmCompositor.ensureInitialized({ width: 16, height: 16 });
			backend = backendOfCanvas(wasmCompositor.getCanvas());
		} catch {
			backend = "canvas2d";
		}
	}
	let description: string | null = null;
	let fallbackAdapter = false;
	const gpu = (
		navigator as Navigator & {
			gpu?: {
				requestAdapter(): Promise<{
					info?: {
						description?: string;
						vendor?: string;
						architecture?: string;
					};
					isFallbackAdapter?: boolean;
				} | null>;
			};
		}
	).gpu;
	if (backend === "webgpu" && gpu) {
		const adapter = await gpu.requestAdapter().catch(() => null);
		const info = adapter?.info;
		description =
			[info?.vendor, info?.architecture, info?.description]
				.filter(Boolean)
				.join(" ") || null;
		fallbackAdapter = Boolean(adapter?.isFallbackAdapter);
	}
	description ??= webglDescription();
	const info: RendererInfo = {
		backend,
		software:
			backend === "canvas2d" ||
			fallbackAdapter ||
			isSoftwareRenderer(description),
		description,
	};
	if (typeof window !== "undefined") window.__opencutRenderer = info;
	return info;
}
