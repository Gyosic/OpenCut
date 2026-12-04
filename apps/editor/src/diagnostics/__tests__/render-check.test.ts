import { describe, expect, test } from "bun:test";
import {
	classifyRenderCheck,
	describeBrowser,
	formatRenderCheck,
	type RenderCheckMeasurements,
} from "../render-check";

const goodExport = {
	seconds: 0.7,
	frame: {
		left: [220, 31, 33] as [number, number, number],
		right: [33, 30, 218] as [number, number, number],
	},
	blurDelta: 6,
};

const good: RenderCheckMeasurements = {
	renderer: {
		backend: "webgpu",
		software: false,
		description: "nvidia lovelace",
	},
	preview: { left: [224, 32, 32], right: [32, 32, 224] },
	blurDelta: 3,
	export: goodExport,
	error: null,
};

describe("render check verdicts", () => {
	test("hardware GPU with right colours, blur and a fast export is ok", () => {
		expect(classifyRenderCheck(good)).toEqual({
			checks: { renderer: "ok", colors: "ok", blur: "ok", export: "ok" },
			verdict: "ok",
		});
	});

	test("software rendering, a rough blur or a slow export only warn", () => {
		expect(
			classifyRenderCheck({
				...good,
				renderer: {
					backend: "webgl2",
					software: true,
					description: "swiftshader",
				},
			}).verdict,
		).toBe("warn");
		expect(classifyRenderCheck({ ...good, blurDelta: 35 }).checks.blur).toBe(
			"warn",
		);
		const slow = classifyRenderCheck({
			...good,
			export: { ...goodExport, seconds: 9 },
		});
		expect(slow.checks.export).toBe("warn");
		// An export the browser cannot decode cannot be checked: a warning.
		expect(
			classifyRenderCheck({ ...good, export: { ...goodExport, frame: null } })
				.checks.export,
		).toBe("warn");
	});

	test("black or wrong pictures, a missing blur, failed exports and errors fail", () => {
		const black = classifyRenderCheck({
			...good,
			preview: { left: [0, 0, 0], right: [0, 0, 0] },
		});
		expect(black.checks.colors).toBe("fail");
		expect(black.verdict).toBe("fail");
		expect(classifyRenderCheck({ ...good, blurDelta: 120 }).checks.blur).toBe(
			"fail",
		);
		expect(
			classifyRenderCheck({
				...good,
				export: {
					...goodExport,
					frame: { left: [0, 0, 0], right: [0, 0, 0] },
				},
			}).checks.export,
		).toBe("fail");
		expect(classifyRenderCheck({ ...good, export: null }).checks.export).toBe(
			"fail",
		);
		expect(
			classifyRenderCheck({ ...good, error: "export produced no file" })
				.verdict,
		).toBe("fail");
	});

	test("an unavailable blur reference is skipped, not failed", () => {
		expect(classifyRenderCheck({ ...good, blurDelta: null })).toMatchObject({
			checks: { blur: "skipped" },
			verdict: "ok",
		});
	});
});

test("the summary line names the path, GPU, checks and timings", () => {
	const line = formatRenderCheck({
		...good,
		browser: "Chrome 142",
		os: "Linux",
		...classifyRenderCheck(good),
	});
	expect(line).toBe(
		'verdict=ok renderer=webgpu gpu="nvidia lovelace" software=no os="Linux" browser="Chrome 142" colors=ok(224,32,32|32,32,224) blur=ok(Δ3) export=ok(0.70s,Δ6)',
	);
});

test("browser and OS come from the user agent", () => {
	expect(
		describeBrowser(
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
		),
	).toEqual({ browser: "Edge 142", os: "Windows" });
	expect(
		describeBrowser(
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
		),
	).toEqual({ browser: "Safari 18", os: "macOS" });
	expect(
		describeBrowser(
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
		),
	).toEqual({ browser: "Chrome 142", os: "Linux" });
});
