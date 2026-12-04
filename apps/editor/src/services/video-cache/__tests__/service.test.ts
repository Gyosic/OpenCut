import { describe, expect, test } from "bun:test";
import { VideoCache } from "../service";

/** A fake mediabunny sink: one 0.1 s frame per step from the seek time. */
function fakeSink() {
	return {
		async *canvases(start: number) {
			for (let index = 0; index < 50; index++) {
				await Promise.resolve();
				yield {
					canvas: { width: 16, height: 9 },
					timestamp: Math.floor(start * 10) / 10 + index / 10,
					duration: 0.1,
				};
			}
		},
	};
}

/** WebM-like 15/30 fps: timestamps and durations rounded to 1 ms. */
function webmSink({ fps }: { fps: number }) {
	const at = (index: number) => Math.round((index * 1000) / fps) / 1000;
	return {
		async *canvases(start: number) {
			let index = Math.max(0, Math.floor(start * fps) - 1);
			while (at(index + 1) <= start) index++;
			for (; index < fps * 10; index++) {
				await Promise.resolve();
				yield {
					canvas: { width: 16, height: 9 },
					timestamp: at(index),
					duration: at(index + 1) - at(index),
				};
			}
		},
	};
}

function cacheWithSink(sink: unknown = fakeSink()) {
	const cache = new VideoCache();
	(cache as unknown as { sinks: Map<string, unknown> }).sinks.set("m", {
		sink,
		iterator: null,
		currentFrame: null,
		nextFrame: null,
		lastTime: -1,
		prefetching: false,
		prefetchPromise: null,
	});
	return cache;
}

describe("video cache", () => {
	test("parallel requests before the first frame all get a frame", async () => {
		// The blur background and its clip ask for the same frame at once.
		const cache = cacheWithSink();
		const file = new File([""], "v.webm");
		const [backdrop, clip] = await Promise.all([
			cache.getFrameAt({ mediaId: "m", file, time: 0 }),
			cache.getFrameAt({ mediaId: "m", file, time: 0 }),
		]);
		expect(backdrop?.timestamp).toBe(0);
		expect(clip?.timestamp).toBe(0);
	});

	test("a superseded request returns the frame on screen", async () => {
		const cache = cacheWithSink();
		const file = new File([""], "v.webm");
		await cache.getFrameAt({ mediaId: "m", file, time: 0 });
		const [stale, latest] = await Promise.all([
			cache.getFrameAt({ mediaId: "m", file, time: 3 }),
			cache.getFrameAt({ mediaId: "m", file, time: 4 }),
		]);
		expect(stale?.timestamp).toBe(0);
		expect(latest?.timestamp).toBe(4);
	});

	for (const fps of [15, 30])
		test(`playing ${fps} fps WebM at exact frame times shows every frame`, async () => {
			// Frame k starts at k/fps but is stamped round(k·1000/fps) ms, up to
			// 0.5 ms later; without a tolerance every third frame was held back.
			const cache = cacheWithSink(webmSink({ fps }));
			const file = new File([""], "v.webm");
			const shown: number[] = [];
			for (let frame = 0; frame < fps * 2; frame++) {
				const result = await cache.getFrameAt({
					mediaId: "m",
					file,
					time: frame / fps,
				});
				shown.push(Math.round((result?.timestamp ?? -1) * fps));
			}
			expect(shown).toEqual(
				Array.from({ length: fps * 2 }, (_, frame) => frame),
			);
		});
});
