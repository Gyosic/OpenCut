import { expect, test } from "@playwright/test";
import { gpuScenario } from "./gpu-scenario";

/**
 * T6.6 (D-046): with neither WebGPU nor WebGL2 the editor used to crash.
 * It now draws with the Canvas 2D fallback: banner, preview, blur (as a
 * Canvas 2D filter) and an MP4 export all work, and the blurred export
 * matches the GPU path. Headless Chrome has no WebGPU adapter, so the GPU
 * path here is wgpu on WebGL2 (SwiftShader, flagged as software).
 */
test.skip(
	Boolean(process.env.E2E_GPU),
	"expects the headless software GPU path",
);

test("no GPU: Canvas 2D fallback previews, blurs and exports like the GPU path", async ({
	browser,
	request,
}) => {
	test.setTimeout(300_000);
	const gpuPage = await browser.newPage();
	const gpu = await gpuScenario({
		page: gpuPage,
		request,
		backend: "webgl2",
		software: true,
	});
	await gpuPage.close();
	const fallbackPage = await browser.newPage();
	const fallback = await gpuScenario({
		page: fallbackPage,
		request,
		blockGpu: true,
		backend: "canvas2d",
		software: false,
	});
	console.log(
		"GPU_FALLBACK",
		JSON.stringify({
			webgl2: { middle: gpu.frame.middle, exportMs: gpu.exportMs },
			canvas2d: { middle: fallback.frame.middle, exportMs: fallback.exportMs },
		}),
	);
	// The Canvas 2D blur matches the GPU blur closely at the colour edge.
	expect(Math.abs(gpu.frame.middle[0] - fallback.frame.middle[0])).toBeLessThan(
		30,
	);
	expect(Math.abs(gpu.frame.middle[2] - fallback.frame.middle[2])).toBeLessThan(
		30,
	);
});
