import type { TimelineElement } from "@/timeline";
import { timelineTimeToPixels } from "@/timeline/pixel-utils";

/** Horizontal pixel range of the tracks area that is (nearly) on screen. */
export type VisibleRangePx = { start: number; end: number };

/**
 * Range to render for a scroll position: the viewport plus one viewport of
 * overscan on each side, snapped to quarter viewports so scrolling re-renders
 * the tracks a few times per screen instead of on every pixel (T6.2, D-043).
 * Null (render everything) until the viewport has a size.
 */
export function visibleRangeForScroll({
	scrollLeft,
	viewportWidth,
}: {
	scrollLeft: number;
	viewportWidth: number;
}): VisibleRangePx | null {
	if (!(viewportWidth > 0)) return null;
	const step = Math.max(1, Math.round(viewportWidth / 4));
	const left = Math.floor(Math.max(0, scrollLeft) / step) * step;
	return { start: left - viewportWidth, end: left + 2 * viewportWidth };
}

/**
 * Clips a track should mount: those overlapping `range`, plus any listed in
 * `keepIds` (selected, dragged, drop target) so interactions that started on
 * screen keep their element. Order is preserved.
 */
export function visibleElements<T extends TimelineElement>({
	elements,
	zoomLevel,
	range,
	keepIds,
}: {
	elements: readonly T[];
	zoomLevel: number;
	range: VisibleRangePx | null;
	keepIds: ReadonlySet<string>;
}): T[] {
	if (!range) return [...elements];
	return elements.filter((element) => {
		if (keepIds.has(element.id)) return true;
		const left = timelineTimeToPixels({ time: element.startTime, zoomLevel });
		const right =
			left + timelineTimeToPixels({ time: element.duration, zoomLevel });
		return right >= range.start && left <= range.end;
	});
}
