import { buildDefaultEffectInstance, resolveEffectPasses } from "@/effects";
import { effectsRegistry } from "@/effects/registry";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { fallbackFilter } from "@/services/renderer/compositor/canvas2d-compositor";
import { describeRenderer } from "@/services/renderer/compositor/active-compositor";
import { ImageNode } from "@/services/renderer/nodes/image-node";
import { RootNode } from "@/services/renderer/nodes/root-node";
import type { RendererInfo } from "@/services/renderer/renderer-info";
import { SceneExporter } from "@/services/renderer/scene-exporter";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * Rendering check (T6.8, D-048): on any computer, draws a built-in red/blue
 * test picture through the real renderer and export path, and reports
 * which GPU path runs, whether colours and blur come out right and how fast
 * a 1 s export is. Nothing is sent anywhere; the user copies the summary.
 */

export type CheckStatus = "ok" | "warn" | "fail" | "skipped";
type Rgb = [number, number, number];

export type RenderCheckMeasurements = {
	renderer: RendererInfo;
	/** Sharp preview: left half red, right half blue. */
	preview: { left: Rgb; right: Rgb } | null;
	/** Largest R/B difference between the blurred preview and a CPU reference. */
	blurDelta: number | null;
	export: {
		seconds: number;
		/** Decoded export frame, null when the browser cannot decode it. */
		frame: { left: Rgb; right: Rgb } | null;
		blurDelta: number | null;
	} | null;
	error: string | null;
};

export type RenderCheckResult = RenderCheckMeasurements & {
	browser: string;
	os: string;
	checks: {
		renderer: CheckStatus;
		colors: CheckStatus;
		blur: CheckStatus;
		export: CheckStatus;
	};
	verdict: Exclude<CheckStatus, "skipped">;
};

const WIDTH = 1280;
const HEIGHT = 720;
const RED: Rgb = [224, 32, 32];
const BLUE: Rgb = [32, 32, 224];
const BLUR_INTENSITY = 60;
/** Where the blur is sampled: just left of the red/blue edge. */
const EDGE_SAMPLE = 0.495;
/** Seconds for the 1 s 720p export above which it is called slow. */
const SLOW_EXPORT_SECONDS = 5;

const isRed = ([r, , b]: Rgb) => r > 150 && b < 90;
const isBlue = ([r, , b]: Rgb) => b > 150 && r < 90;

/** Pure verdicts from the measurements (unit-tested). */
export function classifyRenderCheck(
	m: RenderCheckMeasurements,
): Pick<RenderCheckResult, "checks" | "verdict"> {
	const renderer: CheckStatus =
		m.renderer.backend === "canvas2d" || m.renderer.software ? "warn" : "ok";
	const colors: CheckStatus = !m.preview
		? "fail"
		: isRed(m.preview.left) && isBlue(m.preview.right)
			? "ok"
			: "fail";
	const blur: CheckStatus =
		m.blurDelta === null
			? "skipped"
			: m.blurDelta <= 20
				? "ok"
				: m.blurDelta <= 50
					? "warn"
					: "fail";
	let exportStatus: CheckStatus = "fail";
	if (m.export) {
		const frame = m.export.frame;
		if (frame && !(isRed(frame.left) && isBlue(frame.right)))
			exportStatus = "fail";
		else if (!frame || m.export.seconds > SLOW_EXPORT_SECONDS)
			exportStatus = "warn";
		else exportStatus = "ok";
	}
	const all = [renderer, colors, blur, exportStatus];
	const verdict =
		m.error || all.includes("fail")
			? "fail"
			: all.includes("warn")
				? "warn"
				: "ok";
	return {
		checks: { renderer, colors, blur, export: exportStatus },
		verdict,
	};
}

/** One line to paste into a report. */
export function formatRenderCheck(result: RenderCheckResult): string {
	const rgb = (c: Rgb) => c.join(",");
	const parts = [
		`verdict=${result.verdict}`,
		`renderer=${result.renderer.backend}`,
		`gpu="${result.renderer.description ?? "unknown"}"`,
		`software=${result.renderer.software ? "yes" : "no"}`,
		`os="${result.os}"`,
		`browser="${result.browser}"`,
		`colors=${result.checks.colors}${result.preview ? `(${rgb(result.preview.left)}|${rgb(result.preview.right)})` : ""}`,
		`blur=${result.checks.blur}${result.blurDelta === null ? "" : `(Δ${result.blurDelta})`}`,
		`export=${result.checks.export}${result.export ? `(${result.export.seconds.toFixed(2)}s${result.export.blurDelta === null ? ",undecoded" : `,Δ${result.export.blurDelta}`})` : ""}`,
	];
	if (result.error) parts.push(`error="${result.error.replace(/"/g, "'")}"`);
	return parts.join(" ");
}

export function describeBrowser(userAgent: string): {
	browser: string;
	os: string;
} {
	const pick = (pattern: RegExp) => userAgent.match(pattern)?.[1];
	const browser =
		(pick(/Edg\/(\d+)/) && `Edge ${pick(/Edg\/(\d+)/)}`) ||
		(pick(/Firefox\/(\d+)/) && `Firefox ${pick(/Firefox\/(\d+)/)}`) ||
		(pick(/Chrome\/(\d+)/) && `Chrome ${pick(/Chrome\/(\d+)/)}`) ||
		(pick(/Version\/(\d+).*Safari/) &&
			`Safari ${pick(/Version\/(\d+).*Safari/)}`) ||
		"unknown";
	const os = /Windows/.test(userAgent)
		? "Windows"
		: /Mac OS X|Macintosh/.test(userAgent)
			? "macOS"
			: /Android/.test(userAgent)
				? "Android"
				: /Linux/.test(userAgent)
					? "Linux"
					: "unknown";
	return { browser, os };
}

function testPicture({ blur }: { blur: number }): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas 2D is not available");
	const paint = (target: CanvasRenderingContext2D) => {
		target.fillStyle = `rgb(${RED.join(",")})`;
		target.fillRect(0, 0, WIDTH / 2, HEIGHT);
		target.fillStyle = `rgb(${BLUE.join(",")})`;
		target.fillRect(WIDTH / 2, 0, WIDTH / 2, HEIGHT);
	};
	if (blur <= 0) {
		paint(ctx);
		return canvas;
	}
	// Reference blur on the CPU: paint wide, blur, crop (no edge darkening).
	paint(ctx);
	const copy = document.createElement("canvas");
	copy.width = WIDTH;
	copy.height = HEIGHT;
	const copyCtx = copy.getContext("2d");
	if (!copyCtx) throw new Error("Canvas 2D is not available");
	copyCtx.drawImage(canvas, 0, 0);
	ctx.filter = `blur(${blur}px)`;
	ctx.drawImage(copy, 0, 0);
	ctx.filter = "none";
	return canvas;
}

function sample(
	ctx: CanvasRenderingContext2D,
	{ width, height }: { width: number; height: number },
	at: number,
): Rgb {
	const [r, g, b] = ctx.getImageData(
		Math.round(width * at),
		Math.round(height / 2),
		1,
		1,
	).data;
	return [r, g, b];
}

const delta = (a: Rgb, b: Rgb) =>
	Math.max(Math.abs(a[0] - b[0]), Math.abs(a[2] - b[2]));

function scene({ url, blurred }: { url: string; blurred: boolean }) {
	const duration = TICKS_PER_SECOND;
	const effect = buildDefaultEffectInstance({ effectType: "blur" });
	effect.params = { ...effect.params, intensity: BLUR_INTENSITY };
	const root = new RootNode({ duration });
	root.add(
		new ImageNode({
			url,
			duration,
			timeOffset: 0,
			trimStart: 0,
			trimEnd: 0,
			transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 },
			opacity: 1,
			effects: blurred ? [effect] : [],
			masks: [],
		}),
	);
	return { root, effect };
}

async function decodeFrame(buffer: ArrayBuffer) {
	const url = URL.createObjectURL(new Blob([buffer], { type: "video/mp4" }));
	const video = document.createElement("video");
	video.muted = true;
	try {
		await new Promise<void>((resolve, reject) => {
			video.onloadeddata = () => resolve();
			video.onerror = () => reject(new Error("decode"));
			video.src = url;
		});
		await new Promise<void>((resolve) => {
			video.onseeked = () => resolve();
			video.currentTime = 0.5;
		});
		const canvas = document.createElement("canvas");
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;
		const ctx = canvas.getContext("2d", { willReadFrequently: true });
		if (!ctx) return null;
		ctx.drawImage(video, 0, 0);
		return {
			left: sample(ctx, canvas, 0.1),
			right: sample(ctx, canvas, 0.9),
			edge: sample(ctx, canvas, EDGE_SAMPLE),
		};
	} catch {
		return null;
	} finally {
		URL.revokeObjectURL(url);
	}
}

export async function runRenderCheck(): Promise<RenderCheckResult> {
	const { browser, os } = describeBrowser(navigator.userAgent);
	const measurements: RenderCheckMeasurements = {
		renderer: { backend: "canvas2d", software: true, description: null },
		preview: null,
		blurDelta: null,
		export: null,
		error: null,
	};
	let url: string | null = null;
	try {
		measurements.renderer = await describeRenderer();
		const picture = testPicture({ blur: 0 });
		url = URL.createObjectURL(
			await new Promise<Blob>((resolve, reject) =>
				picture.toBlob(
					(blob) => (blob ? resolve(blob) : reject(new Error("toBlob"))),
					"image/png",
				),
			),
		);
		const fps = { numerator: 30, denominator: 1 };
		const renderer = new CanvasRenderer({ width: WIDTH, height: HEIGHT, fps });
		const target = document.createElement("canvas");
		target.width = WIDTH;
		target.height = HEIGHT;
		const ctx = target.getContext("2d", { willReadFrequently: true });
		if (!ctx) throw new Error("Canvas 2D is not available");
		const time = TICKS_PER_SECOND / 2;

		const sharp = scene({ url, blurred: false });
		await renderer.renderToCanvas({
			node: sharp.root,
			time,
			targetCanvas: target,
		});
		measurements.preview = {
			left: sample(ctx, target, 0.25),
			right: sample(ctx, target, 0.75),
		};

		// Same sigma the GPU passes use, applied on the CPU as the reference.
		const blurred = scene({ url, blurred: true });
		const passes = resolveEffectPasses({
			definition: effectsRegistry.get("blur"),
			effectParams: blurred.effect.params,
			width: WIDTH,
			height: HEIGHT,
		});
		const { sigma } = fallbackFilter({ groups: [passes] });
		const referenceCtx = testPicture({ blur: sigma }).getContext("2d", {
			willReadFrequently: true,
		});
		const supportsFilter = referenceCtx !== null && "filter" in referenceCtx;
		const reference = referenceCtx
			? sample(referenceCtx, { width: WIDTH, height: HEIGHT }, EDGE_SAMPLE)
			: null;
		await renderer.renderToCanvas({
			node: blurred.root,
			time,
			targetCanvas: target,
		});
		if (reference && supportsFilter)
			measurements.blurDelta = delta(
				sample(ctx, target, EDGE_SAMPLE),
				reference,
			);

		const exporter = new SceneExporter({
			width: WIDTH,
			height: HEIGHT,
			fps,
			format: "mp4",
			quality: "medium",
		});
		const started = performance.now();
		const buffer = await exporter.export({ rootNode: blurred.root });
		const seconds = (performance.now() - started) / 1000;
		if (!buffer) throw new Error("export produced no file");
		const frame = await decodeFrame(buffer);
		measurements.export = {
			seconds,
			frame: frame ? { left: frame.left, right: frame.right } : null,
			blurDelta:
				frame && reference && supportsFilter
					? delta(frame.edge, reference)
					: null,
		};
	} catch (error) {
		measurements.error = error instanceof Error ? error.message : String(error);
	} finally {
		if (url) URL.revokeObjectURL(url);
	}
	return {
		...measurements,
		browser,
		os,
		...classifyRenderCheck(measurements),
	};
}
