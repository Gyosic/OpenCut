import { describe, expect, test } from "bun:test";
import { exportFrameCount } from "../scene-exporter";

describe("export frame count", () => {
	test("a final frame that starts before the end is exported", () => {
		// 30 frames at 15 fps probe as 1.99967 s (239 960 ticks at 120 000/s).
		expect(
			exportFrameCount({ durationTicks: 239_960, ticksPerFrame: 8_000 }),
		).toBe(30);
		expect(
			exportFrameCount({ durationTicks: 240_000, ticksPerFrame: 8_000 }),
		).toBe(30);
		expect(
			exportFrameCount({ durationTicks: 240_001, ticksPerFrame: 8_000 }),
		).toBe(31);
		expect(exportFrameCount({ durationTicks: 0, ticksPerFrame: 8_000 })).toBe(
			0,
		);
	});
});
