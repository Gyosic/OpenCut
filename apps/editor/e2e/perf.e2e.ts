import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { bridgeTool, getTracks, openNewProject } from "./helpers";
import { longMedia } from "./perf/long-media";

/**
 * Performance baseline (T6.1). Opt-in: E2E_PERF=1 (bun run test:perf).
 * Long media is generated once (perf/long-media.ts). Numbers are written to
 * test-results/perf/report.json; assertions are only coarse guards so the
 * suite reports regressions without flaking on a busy machine.
 */
const MINUTES = Number(process.env.E2E_PERF_MINUTES ?? 10);
const CLIPS = Number(process.env.E2E_PERF_CLIPS ?? 300);

type Report = Record<string, unknown>;

const heapMb = (page: Page) =>
	page.evaluate(() => {
		const memory = (
			performance as Performance & { memory?: { usedJSHeapSize: number } }
		).memory;
		return memory ? Math.round(memory.usedJSHeapSize / 1e5) / 10 : null;
	});

const stats = (values: number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	const pick = (q: number) =>
		sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
	return {
		count: values.length,
		p50: Math.round(pick(0.5)),
		p95: Math.round(pick(0.95)),
		max: Math.round(sorted[sorted.length - 1] ?? 0),
	};
};

/**
 * Installs a sampler that hashes a 32x18 copy of the preview canvas every
 * animation frame and records when it changes; also collects long tasks.
 */
async function installProbes(page: Page) {
	await page.evaluate(() => {
		type Probe = {
			changes: number[];
			longTasks: number[];
			last: string;
			ticks: number;
		};
		const probe: Probe = { changes: [], longTasks: [], last: "", ticks: 0 };
		(window as unknown as { __perf: Probe }).__perf = probe;
		const small = document.createElement("canvas");
		small.width = 32;
		small.height = 18;
		const ctx = small.getContext("2d", { willReadFrequently: true });
		const tick = () => {
			probe.ticks++;
			const source = document.querySelector<HTMLCanvasElement>(
				'[data-testid="preview-canvas"] canvas',
			);
			if (source && ctx && source.width > 0) {
				ctx.drawImage(source, 0, 0, 32, 18);
				const data = ctx.getImageData(0, 0, 32, 18).data;
				let hash = 0;
				for (let i = 0; i < data.length; i += 4)
					hash = (hash * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7) | 0;
				const key = String(hash);
				if (key !== probe.last) {
					probe.last = key;
					probe.changes.push(performance.now());
				}
			}
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries())
				probe.longTasks.push(entry.duration);
		}).observe({ type: "longtask", buffered: false });
	});
}

const probe = (page: Page) =>
	page.evaluate(() => {
		const value = (
			window as unknown as {
				__perf: { changes: number[]; longTasks: number[]; ticks: number };
			}
		).__perf;
		return {
			changes: [...value.changes],
			longTasks: [...value.longTasks],
			ticks: value.ticks,
			now: performance.now(),
		};
	});

/** Milliseconds from `action` until the preview shows a different frame. */
async function previewLatency(page: Page, action: () => Promise<void>) {
	const before = await probe(page);
	await action();
	const handle = await page.waitForFunction(
		(since) => {
			const changes = (window as unknown as { __perf: { changes: number[] } })
				.__perf.changes;
			const next = changes.find((time) => time > since);
			return next === undefined ? false : next - since;
		},
		before.now,
		{ timeout: 30_000, polling: "raf" },
	);
	return (await handle.jsonValue()) as number;
}

test("performance baseline with long media and many clips", async ({
	page,
	request,
}) => {
	test.skip(!process.env.E2E_PERF, "opt-in: E2E_PERF=1 bun run test:perf");
	test.setTimeout(30 * 60_000);
	const report: Report = {
		minutes: MINUTES,
		clips: CLIPS,
		date: new Date().toISOString(),
	};
	const media = await longMedia({ minutes: MINUTES });
	await openNewProject({ page, request });
	report.heapStartMb = await heapMb(page);

	// 1. Import a long video and a long WAV.
	let started = Date.now();
	for (const path of [media.video, media.audio])
		await page
			.locator('input[type="file"]:not([accept=".opencut"])')
			.first()
			.setInputFiles(path);
	for (const name of [media.video, media.audio].map((path) =>
		path.split("/").pop(),
	))
		await expect(page.locator(`span[title="${name}"]`)).toBeVisible({
			timeout: 300_000,
		});
	report.importMs = Date.now() - started;

	started = Date.now();
	for (const path of [media.video, media.audio]) {
		const name = path.split("/").pop();
		const tile = page
			.locator("div.group", { has: page.locator(`span[title="${name}"]`) })
			.first();
		await tile.hover();
		await tile.locator("button").first().click();
	}
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).flatMap((track) => track.clips).length,
			{
				timeout: 120_000,
			},
		)
		.toBe(2);
	report.addToTimelineMs = Date.now() - started;
	// New projects adopt the first video's frame rate.
	report.projectFps = (
		await bridgeTool<{ fps: number }>({ request, name: "get_project_state" })
	).output.fps;
	await installProbes(page);
	// First picture of the new clip (the probe records its first sample too).
	await page.waitForFunction(
		() =>
			(window as unknown as { __perf: { changes: number[] } }).__perf.changes
				.length > 0,
		undefined,
		{ timeout: 60_000 },
	);
	report.firstFrameAfterAddMs = Date.now() - started;
	report.heapAfterImportMb = await heapMb(page);

	// 2. Seeks: far jumps (End/Home) and 5 s steps, preview latency each.
	const far: number[] = [];
	const near: number[] = [];
	// Focus the page outside any input so the editor shortcuts fire.
	await page.evaluate(() =>
		(document.activeElement as HTMLElement | null)?.blur(),
	);
	await page.mouse.click(700, 820);
	await expect
		.poll(async () => {
			await page.keyboard.press("End");
			return (
				await bridgeTool<{ time: number }>({
					request,
					name: "get_current_playhead",
				})
			).output.time;
		})
		.toBeGreaterThan(10);
	await page.keyboard.press("Home");
	await page.waitForTimeout(1000);
	for (let round = 0; round < 4; round++) {
		// End is the timeline end (no frame there); 5 s back is the last scene.
		far.push(
			await previewLatency(page, async () => {
				await page.keyboard.press("End");
				await page.keyboard.press("Shift+ArrowLeft");
			}),
		);
		far.push(await previewLatency(page, () => page.keyboard.press("Home")));
	}
	for (let step = 0; step < 10; step++)
		near.push(
			await previewLatency(page, () => page.keyboard.press("Shift+ArrowRight")),
		);
	report.seekFarMs = stats(far);
	report.seekNearMs = stats(near);

	// 3. Playback: distinct preview frames per second over 5 s (source is 15 fps).
	await page.keyboard.press("Home");
	await page.waitForTimeout(500);
	await page.evaluate(() => {
		window.__renderPerf = true;
	});
	const playStart = await probe(page);
	await page.keyboard.press("Space");
	await page.waitForTimeout(5_000);
	await page.keyboard.press("Space");
	report.playbackRenderSpans = await page.evaluate(() => {
		window.__renderPerf = false;
		const summary = window.__renderPerfSummary;
		return summary
			? {
					frames: summary.frames,
					windowMs: summary.windowMs,
					spans: summary.spans.slice(0, 6),
					counters: summary.counters,
				}
			: null;
	});
	const playEnd = await probe(page);
	const frames = playEnd.changes.filter((time) => time > playStart.now + 300);
	report.probeSamplesPerSecond = Math.round(
		(playEnd.ticks - playStart.ticks) / ((playEnd.now - playStart.now) / 1000),
	);
	report.playbackFps =
		Math.round(
			(frames.length / ((playEnd.now - playStart.now - 300) / 1000)) * 10,
		) / 10;
	report.playbackLongTasks = stats(
		playEnd.longTasks.slice(playStart.longTasks.length),
	);

	// 4. Many clips: split the video into CLIPS pieces in one batch, then edit.
	const duration = MINUTES * 60;
	const calls = Array.from({ length: CLIPS - 1 }, (_, index) => ({
		name: "split_at_time",
		input: { time: Math.round((((index + 1) * duration) / CLIPS) * 100) / 100 },
	}));
	started = Date.now();
	const before = await probe(page);
	// The bridge takes at most 100 calls per batch.
	report.batchSplitOk = true;
	for (let offset = 0; offset < calls.length; offset += 100) {
		const batch = await (
			await request.post("/api/agent/bridge/call", {
				data: {
					type: "batch",
					label: "perf splits",
					calls: calls.slice(offset, offset + 100),
				},
				timeout: 300_000,
			})
		).json();
		if (!(batch.delivered && batch.result?.ok)) {
			report.batchSplitOk = false;
			throw new Error(`batch failed: ${JSON.stringify(batch).slice(0, 500)}`);
		}
	}
	report.batchSplitMs = Date.now() - started;
	const tracks = await getTracks({ request });
	report.clipCount = tracks.flatMap((track) => track.clips).length;
	const timings: number[] = [];
	for (let index = 0; index < 10; index++) {
		const clip = tracks[0].clips[index * 3] as { id: string };
		const t0 = Date.now();
		const result = await bridgeTool({
			request,
			name: "set_clip_properties",
			input: { clipId: clip.id, opacity: index % 2 ? 1 : 0.9 },
		});
		expect(result.ok).toBe(true);
		timings.push(Date.now() - t0);
	}
	report.editRoundTripMs = stats(timings);
	const t0 = Date.now();
	await bridgeTool({ request, name: "undo" });
	report.undoMs = Date.now() - t0;
	// Zoom the timeline all the way in and out with many clips on screen.
	const zoomStart = await probe(page);
	for (let i = 0; i < 6; i++) await page.keyboard.press("Control+Equal");
	for (let i = 0; i < 6; i++) await page.keyboard.press("Control+Minus");
	await page.waitForTimeout(500);
	const zoomEnd = await probe(page);
	report.manyClipsLongTasks = stats(
		zoomEnd.longTasks.slice(before.longTasks.length),
	);
	report.zoomLongTasks = stats(
		zoomEnd.longTasks.slice(zoomStart.longTasks.length),
	);
	report.heapManyClipsMb = await heapMb(page);

	// 5. Export the first 60 s (cut the rest first) and time it.
	await bridgeTool({
		request,
		name: "remove_time_range",
		input: { start: 60, end: duration },
	});
	await page.getByRole("button", { name: "Export", exact: true }).click();
	const exportPanel = page.getByRole("dialog").filter({
		has: page.getByRole("heading", { name: "Export project", exact: true }),
	});
	started = Date.now();
	const downloadPromise = page.waitForEvent("download", {
		timeout: 20 * 60_000,
	});
	await exportPanel
		.getByRole("button", { name: "Export", exact: true })
		.click();
	const download = await downloadPromise;
	expect(await download.failure()).toBeNull();
	report.export60sMs = Date.now() - started;
	report.exportRealtimeFactor =
		Math.round((60_000 / (report.export60sMs as number)) * 100) / 100;
	report.heapEndMb = await heapMb(page);

	const dir = join(__dirname, "..", "test-results", "perf");
	await mkdir(dir, { recursive: true });
	await writeFile(
		join(dir, "report.json"),
		`${JSON.stringify(report, null, 2)}\n`,
	);
	console.log("PERF", JSON.stringify(report));

	// Coarse guards only.
	expect(report.batchSplitOk).toBe(true);
	expect(report.clipCount).toBeGreaterThanOrEqual(CLIPS);
	expect((report.seekFarMs as { p95: number }).p95).toBeLessThan(5_000);
	expect(report.playbackFps as number).toBeGreaterThan(5);
});
