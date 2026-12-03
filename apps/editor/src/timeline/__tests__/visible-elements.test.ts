import { describe, expect, test } from "bun:test";
import { textClip, videoClip } from "@/agent/__tests__/fixtures";
import {
	visibleElements,
	visibleRangeForScroll,
} from "@/timeline/components/visible-elements";
import { getTimelinePixelsPerSecond } from "@/timeline/pixel-utils";

describe("timeline clip windowing (T6.2)", () => {
	test("range covers the viewport plus one viewport each side, snapped", () => {
		expect(
			visibleRangeForScroll({ scrollLeft: 0, viewportWidth: 0 }),
		).toBeNull();
		expect(
			visibleRangeForScroll({ scrollLeft: 0, viewportWidth: 1000 }),
		).toEqual({
			start: -1000,
			end: 2000,
		});
		// Scrolling less than a quarter viewport keeps the same range.
		expect(
			visibleRangeForScroll({ scrollLeft: 240, viewportWidth: 1000 }),
		).toEqual(visibleRangeForScroll({ scrollLeft: 10, viewportWidth: 1000 }));
		expect(
			visibleRangeForScroll({ scrollLeft: 5_260, viewportWidth: 1000 }),
		).toEqual({
			start: 4_250,
			end: 7_250,
		});
	});

	test("only clips overlapping the range, plus kept ones, in order", () => {
		const zoomLevel = 1;
		const pps = getTimelinePixelsPerSecond({ zoomLevel });
		const clips = Array.from({ length: 600 }, (_, index) =>
			videoClip({ id: `v${index}`, start: index, duration: 1 }),
		);
		// Window of 10 seconds starting at 100 s.
		const range = { start: 100 * pps, end: 110 * pps };
		const shown = visibleElements({
			elements: clips,
			zoomLevel,
			range,
			keepIds: new Set(["v3", "v599"]),
		});
		expect(shown.map((clip) => clip.id)).toEqual([
			"v3",
			// 99–100 s touches the start edge, 110–111 s touches the end edge.
			...Array.from({ length: 12 }, (_, index) => `v${99 + index}`),
			"v599",
		]);
		// No range yet (unmeasured viewport): everything.
		expect(
			visibleElements({
				elements: clips,
				zoomLevel,
				range: null,
				keepIds: new Set(),
			}),
		).toHaveLength(600);
		// A long clip spanning the whole window stays.
		const long = textClip({
			id: "long",
			start: 0,
			duration: 500,
			content: "x",
		});
		expect(
			visibleElements({
				elements: [long],
				zoomLevel,
				range,
				keepIds: new Set(),
			}),
		).toHaveLength(1);
	});
});
