import { describe, expect, test } from "bun:test";
import { t, videoClip } from "@/agent/__tests__/fixtures";
import type { TimelineElement } from "@/timeline";
import { opacityRampFactor, planTrackTransitions } from "../transitions";

const clip = (
	id: string,
	start: number,
	duration: number,
	extra: Partial<TimelineElement> = {},
) => ({ ...videoClip({ id, start, duration }), ...extra }) as TimelineElement;

describe("transition plan (T4.4, D-030)", () => {
	test("crossfade extends the outgoing clip and fades the incoming one in on top", () => {
		const plan = planTrackTransitions({
			elements: [
				clip("a", 0, 4),
				clip("b", 4, 4, {
					transitionIn: { type: "crossfade", duration: t(1) },
				}),
			],
		});
		expect(plan.get("a")).toEqual({
			extend: t(1),
			// No trimmed-off source after "a": its last frame is held.
			holdFrom: t(4),
			ramps: [],
		});
		expect(plan.get("b")?.ramps).toEqual([
			{ start: t(4), end: t(5), from: 0, to: 1 },
		]);
		const ramps = plan.get("b")?.ramps;
		expect(opacityRampFactor({ ramps, time: t(4) })).toBe(0);
		expect(opacityRampFactor({ ramps, time: t(4.5) })).toBeCloseTo(0.5, 6);
		expect(opacityRampFactor({ ramps, time: t(6) })).toBe(1);
	});

	test("a crossfade uses trimmed-off source when there is enough", () => {
		const plan = planTrackTransitions({
			elements: [
				clip("a", 0, 4, { trimEnd: t(2) }),
				clip("b", 4, 4, {
					transitionIn: { type: "crossfade", duration: t(1) },
				}),
			],
		});
		expect(plan.get("a")?.holdFrom).toBeUndefined();
		expect(plan.get("a")?.extend).toBe(t(1));
	});

	test("dip splits the length between fading out and fading in", () => {
		const plan = planTrackTransitions({
			elements: [
				clip("a", 0, 4),
				clip("b", 4, 4, { transitionIn: { type: "dip", duration: t(1) } }),
			],
		});
		expect(plan.get("a")).toEqual({
			extend: 0,
			ramps: [{ start: t(3.5), end: t(4), from: 1, to: 0 }],
		});
		expect(plan.get("b")?.ramps).toEqual([
			{ start: t(4), end: t(4.5), from: 0, to: 1 },
		]);
		const out = plan.get("a")?.ramps;
		expect(opacityRampFactor({ ramps: out, time: t(3) })).toBe(1);
		expect(opacityRampFactor({ ramps: out, time: t(3.75) })).toBeCloseTo(
			0.5,
			6,
		);
	});

	test("without a touching previous clip both types fade in; lengths are clamped", () => {
		const plan = planTrackTransitions({
			elements: [
				clip("a", 0, 3),
				// 1 s gap before b.
				clip("b", 4, 2, {
					transitionIn: { type: "crossfade", duration: t(5) },
				}),
				clip("c", 6, 1, { hidden: true } as Partial<TimelineElement>),
				clip("d", 7, 3, { transitionIn: { type: "dip", duration: t(2) } }),
			],
		});
		expect(plan.get("a")).toBeUndefined();
		// Clamped to b's own 2 s.
		expect(plan.get("b")?.ramps).toEqual([
			{ start: t(4), end: t(6), from: 0, to: 1 },
		]);
		// The hidden clip does not count as a neighbour.
		expect(plan.get("c")).toBeUndefined();
		expect(plan.get("d")?.ramps).toEqual([
			{ start: t(7), end: t(9), from: 0, to: 1 },
		]);
	});
});
