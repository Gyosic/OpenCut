import { describe, expect, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "..";
import {
	resolveEffectiveAudioGain,
	resolveFadeGain,
	hasGainEnvelope,
} from "@/timeline/audio-state";
import type { AgentToolResult } from "../types";
import { audioClip, setupEditor, t, tracksOf } from "./fixtures";

const registry = createDefaultAgentToolRegistry();

function setup() {
	return setupEditor({
		audio: [
			[{ ...audioClip({ id: "a1", start: 0, duration: 10 }), volume: 0 }],
		],
	});
}

function call(
	editor: ReturnType<typeof setup>,
	name: string,
	input: Record<string, unknown>,
): AgentToolResult {
	return registry.execute({ editor, call: { name, input } });
}

const clip = (editor: ReturnType<typeof setup>, index = 0) =>
	tracksOf(editor).audio[0].elements[index];

describe("audio fades and volume (T3.7)", () => {
	test("fades shape the same gain preview and export use", () => {
		const element = {
			...audioClip({ id: "x", start: 0, duration: 10 }),
			volume: -6,
			fadeIn: t(2),
			fadeOut: t(4),
		};
		expect(hasGainEnvelope({ element })).toBe(true);
		expect(resolveFadeGain({ element, localTime: 0 })).toBe(0);
		expect(resolveFadeGain({ element, localTime: 1 })).toBeCloseTo(0.5);
		expect(resolveFadeGain({ element, localTime: 5 })).toBe(1);
		expect(resolveFadeGain({ element, localTime: 8 })).toBeCloseTo(0.5);
		expect(resolveFadeGain({ element, localTime: 10 })).toBe(0);
		// Volume and fade multiply.
		expect(resolveEffectiveAudioGain({ element, localTime: 1 })).toBeCloseTo(
			10 ** (-6 / 20) * 0.5,
		);
		// Fades longer than a trimmed clip scale down together.
		const trimmed = { ...element, duration: t(3) };
		expect(resolveFadeGain({ element: trimmed, localTime: 1 })).toBeCloseTo(1);
		expect(resolveFadeGain({ element: trimmed, localTime: 0.5 })).toBeCloseTo(
			0.5,
		);
		expect(
			hasGainEnvelope({
				element: audioClip({ id: "y", start: 0, duration: 1 }),
			}),
		).toBe(false);
	});

	test("set_clip_properties sets volumeDb and fades in seconds, as one undo step", () => {
		const editor = setup();
		const result = call(editor, "set_clip_properties", {
			clipId: "a1",
			volumeDb: -6,
			fadeIn: 1.5,
			fadeOut: 2,
		});
		expect(result).toMatchObject({
			ok: true,
			output: { volumeDb: -6, fadeIn: 1.5, fadeOut: 2 },
		});
		expect(clip(editor)).toMatchObject({
			volume: -6,
			fadeIn: t(1.5),
			fadeOut: t(2),
		});

		// 0 removes a fade; the other one stays.
		call(editor, "set_clip_properties", { clipId: "a1", fadeIn: 0 });
		expect(clip(editor).fadeIn).toBeUndefined();
		expect(clip(editor).fadeOut).toBe(t(2));

		editor.command.undo();
		editor.command.undo();
		expect(clip(editor)).toMatchObject({ volume: 0 });
		expect(clip(editor).fadeIn).toBeUndefined();
		expect(clip(editor).fadeOut).toBeUndefined();
	});

	test("rejects fades that do not fit and volumes outside −60…+20 dB", () => {
		const editor = setup();
		expect(
			call(editor, "set_clip_properties", {
				clipId: "a1",
				fadeIn: 6,
				fadeOut: 5,
			}),
		).toMatchObject({ ok: false, error: { code: "OUT_OF_RANGE" } });
		expect(
			call(editor, "set_clip_properties", { clipId: "a1", volumeDb: 30 }),
		).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
		expect(editor.command.canUndo()).toBe(false);
	});

	test("splitting keeps the fade-in on the left part and the fade-out on the right", () => {
		const editor = setup();
		call(editor, "set_clip_properties", {
			clipId: "a1",
			fadeIn: 1,
			fadeOut: 2,
		});
		const split = call(editor, "split_clip", { clipId: "a1", time: 5 });
		expect(split.ok).toBe(true);
		const [left, right] = [...tracksOf(editor).audio[0].elements].sort(
			(a, b) => a.startTime - b.startTime,
		);
		expect(left.fadeIn).toBe(t(1));
		expect(left.fadeOut).toBeUndefined();
		expect(right.fadeIn).toBeUndefined();
		expect(right.fadeOut).toBe(t(2));
	});
});
