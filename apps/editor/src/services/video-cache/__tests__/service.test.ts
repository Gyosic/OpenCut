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

function cacheWithSink() {
	const cache = new VideoCache();
	(cache as unknown as { sinks: Map<string, unknown> }).sinks.set("m", {
		sink: fakeSink(),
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
});
