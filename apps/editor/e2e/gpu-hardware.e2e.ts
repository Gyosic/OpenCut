import { expect, test } from "@playwright/test";
import { gpuScenario } from "./gpu-scenario";

/**
 * Hardware WebGPU path (K-057). Opt-in: E2E_GPU=1 on a machine with a GPU,
 * Vulkan drivers and a display (playwright.config.ts opens visible Chrome
 * with Vulkan; headless Chrome reads hardware WebGPU canvases as black). Checks that the editor really runs on WebGPU (not a
 * fallback adapter), previews, blurs and exports, and that the blurred
 * export matches the software paths (gpu-fallback.e2e.ts: about
 * [180, 30, 71] at the colour edge).
 */
test.skip(!process.env.E2E_GPU, "set E2E_GPU=1 on a machine with a GPU");
test("hardware GPU: WebGPU previews, blurs and exports", async ({
	page,
	request,
}) => {
	test.setTimeout(180_000);
	const result = await gpuScenario({
		page,
		request,
		backend: "webgpu",
		software: false,
	});
	console.log(
		"GPU_HARDWARE",
		JSON.stringify({
			renderer: result.renderer,
			middle: result.frame.middle,
			exportMs: result.exportMs,
		}),
	);
	expect(result.renderer?.software).toBe(false);
	expect(Math.abs(result.frame.middle[0] - 180)).toBeLessThan(30);
	expect(Math.abs(result.frame.middle[2] - 71)).toBeLessThan(30);
});
