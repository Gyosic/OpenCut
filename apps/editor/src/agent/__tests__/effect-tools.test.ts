import { describe, expect, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "..";
import type { AgentToolResult } from "../types";
import {
	audioClip,
	setupEditor,
	textClip,
	tracksOf,
	videoClip,
} from "./fixtures";

const registry = createDefaultAgentToolRegistry();

function setup() {
	return setupEditor({
		main: [
			videoClip({ id: "v1", start: 0, duration: 5 }),
			videoClip({ id: "v2", start: 5, duration: 5 }),
		],
		audio: [[audioClip({ id: "a1", start: 0, duration: 5 })]],
		text: [[textClip({ id: "t1", start: 0, duration: 2, content: "hi" })]],
	});
}

function call(
	editor: ReturnType<typeof setup>,
	name: string,
	input: Record<string, unknown>,
): AgentToolResult {
	return registry.execute({ editor, call: { name, input } });
}

const effectsOf = (editor: ReturnType<typeof setup>, id: string) => {
	const element = tracksOf(editor).main.elements.find(
		(candidate) => candidate.id === id,
	);
	return element && "effects" in element ? (element.effects ?? []) : [];
};

describe("apply_effect / remove_effect (T4.3)", () => {
	test("adds a region mosaic to several clips as one undo step, then updates it in place", () => {
		const editor = setup();
		const result = call(editor, "apply_effect", {
			clipIds: ["v1", "v2"],
			effect: "mosaic",
			params: { x: 10, y: 20, width: 30, height: 25, shape: "ellipse" },
		});
		expect(result).toMatchObject({ ok: true, changed: true });
		for (const id of ["v1", "v2"]) {
			expect(effectsOf(editor, id)).toEqual([
				expect.objectContaining({
					type: "mosaic",
					enabled: true,
					params: {
						blockSize: 24,
						shape: "ellipse",
						x: 10,
						y: 20,
						width: 30,
						height: 25,
					},
				}),
			]);
		}
		// The agent sees the effect and its params.
		const timeline = call(editor, "get_timeline", {});
		expect(JSON.stringify(timeline)).toContain('"type":"mosaic"');

		// Applying again updates the existing instance instead of stacking.
		const id = effectsOf(editor, "v1")[0].id;
		call(editor, "apply_effect", {
			clipIds: ["v1"],
			effect: "mosaic",
			params: { blockSize: 60 },
		});
		expect(effectsOf(editor, "v1")).toHaveLength(1);
		expect(effectsOf(editor, "v1")[0]).toMatchObject({
			id,
			params: { blockSize: 60, x: 10 },
		});
		expect(
			call(editor, "apply_effect", {
				clipIds: ["v1"],
				effect: "mosaic",
				params: { blockSize: 60 },
			}),
		).toMatchObject({ ok: true, changed: false });

		editor.command.undo();
		expect(effectsOf(editor, "v1")[0].params.blockSize).toBe(24);
		editor.command.undo();
		expect(effectsOf(editor, "v1")).toEqual([]);
		expect(effectsOf(editor, "v2")).toEqual([]);
	});

	test("rejects bad params, unsupported clips and unknown ids without changing anything", () => {
		const editor = setup();
		const code = (input: Record<string, unknown>) => {
			const result = call(editor, "apply_effect", {
				clipIds: ["v1"],
				effect: "color-correction",
				...input,
			});
			return result.ok ? "ok" : result.error.code;
		};
		expect(code({ params: { brightness: 150 } })).toBe("INVALID_INPUT");
		expect(code({ params: { gamma: 1 } })).toBe("INVALID_INPUT");
		expect(code({ params: { saturation: "low" } })).toBe("INVALID_INPUT");
		expect(code({ effect: "sepia" })).toBe("INVALID_INPUT");
		expect(code({ clipIds: ["v1", "a1"] })).toBe("UNSUPPORTED");
		expect(code({ clipIds: ["nope"] })).toBe("NOT_FOUND");
		expect(effectsOf(editor, "v1")).toEqual([]);

		expect(code({ clipIds: ["t1"], params: { saturation: -100 } })).toBe("ok");
	});

	test("remove_effect takes the effect off and undoes; missing effect is a no-op", () => {
		const editor = setup();
		call(editor, "apply_effect", {
			clipIds: ["v1"],
			effect: "color-correction",
			params: { brightness: 20 },
		});
		call(editor, "apply_effect", { clipIds: ["v1"], effect: "mosaic" });
		expect(effectsOf(editor, "v1").map((effect) => effect.type)).toEqual([
			"color-correction",
			"mosaic",
		]);
		expect(
			call(editor, "remove_effect", {
				clipIds: ["v1", "v2"],
				effect: "color-correction",
			}),
		).toMatchObject({ ok: true, changed: true });
		expect(effectsOf(editor, "v1").map((effect) => effect.type)).toEqual([
			"mosaic",
		]);
		expect(
			call(editor, "remove_effect", { clipIds: ["v2"], effect: "mosaic" }),
		).toMatchObject({ ok: true, changed: false });
		editor.command.undo();
		expect(effectsOf(editor, "v1")).toHaveLength(2);
	});
});
