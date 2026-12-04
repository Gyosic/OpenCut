import { expect, type Page, test } from "@playwright/test";
import { hideGpu } from "./gpu-scenario";
import { openNewProject } from "./helpers";

/**
 * T6.8 (D-048): Settings → Rendering check draws the built-in test picture
 * through the real renderer and export path and reports the GPU path,
 * colours, blur and export time, with a one-line summary to copy.
 */
async function runCheck(page: Page) {
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByRole("tab", { name: "Rendering check" }).click();
	await page.getByTestId("render-check-run").click();
	const result = page.getByTestId("render-check-result");
	await expect(result).toBeVisible({ timeout: 90_000 });
	const status = (key: string) =>
		page.getByTestId(`render-check-${key}`).getAttribute("data-status");
	return {
		verdict: await result.getAttribute("data-verdict"),
		renderer: await status("renderer"),
		colors: await status("colors"),
		blur: await status("blur"),
		export: await status("export"),
		line: (await page.getByTestId("render-check-line").textContent()) ?? "",
	};
}

const gpu = Boolean(process.env.E2E_GPU);

test("rendering check reports this machine's GPU path", async ({
	page,
	request,
}) => {
	test.setTimeout(150_000);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(String(error)));
	await openNewProject({ page, request });
	const check = await runCheck(page);
	console.log("RENDER_CHECK", check.line);
	expect(check.colors).toBe("ok");
	expect(check.blur).toBe("ok");
	expect(["ok", "warn"]).toContain(check.export);
	if (gpu) {
		// Hardware WebGPU (E2E_GPU=1, visible Chrome with Vulkan).
		expect(check.line).toContain("renderer=webgpu");
		expect(check.renderer).toBe("ok");
		expect(check.export).toBe("ok");
		expect(check.verdict).toBe("ok");
	} else {
		// Headless: wgpu on WebGL2 SwiftShader, flagged as software.
		expect(check.line).toContain("renderer=webgl2");
		expect(check.line).toContain("software=yes");
		expect(check.renderer).toBe("warn");
		expect(check.verdict).toBe("warn");
	}
	expect(check.line).toMatch(/export=(ok|warn)\(\d+\.\d\ds,Δ\d+\)/);
	expect(errors).toEqual([]);
});

test("rendering check without any GPU uses the Canvas 2D fallback", async ({
	page,
	request,
}) => {
	test.skip(gpu, "covered by the headless run");
	test.setTimeout(150_000);
	await hideGpu(page);
	await openNewProject({ page, request });
	const check = await runCheck(page);
	console.log("RENDER_CHECK", check.line);
	expect(check.line).toContain("renderer=canvas2d");
	expect(check.renderer).toBe("warn");
	expect(check.colors).toBe("ok");
	expect(check.blur).toBe("ok");
	expect(["ok", "warn"]).toContain(check.export);
	expect(check.verdict).toBe("warn");
});
