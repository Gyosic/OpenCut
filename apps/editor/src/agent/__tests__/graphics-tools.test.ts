import { describe, expect, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "..";
import type { AgentToolResult } from "../types";
import { setupEditor, textClip, tracksOf, videoClip } from "./fixtures";

const registry = createDefaultAgentToolRegistry();

function setup() {
	return setupEditor({
		main: [videoClip({ id: "v1", start: 0, duration: 10 })],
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

const graphics = (editor: ReturnType<typeof setup>) =>
	tracksOf(editor).overlay.flatMap((track) =>
		track.type === "graphic" ? track.elements : [],
	);

describe("annotation graphics (T4.1)", () => {
	test("add_graphic places a styled, rotated arrow on a graphics track as one undo step", () => {
		const editor = setup();
		const result = call(editor, "add_graphic", {
			shape: "arrow",
			start: 1,
			duration: 3,
			params: { color: "#00ff00", bend: 40, heads: "both" },
			position: { x: 200, y: -100 },
			scaleX: 1.5,
			scaleY: 0.5,
			rotation: 45,
		});
		expect(result).toMatchObject({
			ok: true,
			changed: true,
			output: {
				type: "graphic",
				shape: "arrow",
				start: 1,
				end: 4,
				params: { color: "#00ff00", bend: 40, heads: "both", thickness: 24 },
				transform: {
					position: { x: 200, y: -100 },
					scaleX: 1.5,
					scaleY: 0.5,
					rotate: 45,
				},
			},
		});
		expect(graphics(editor)).toHaveLength(1);
		editor.command.undo();
		expect(graphics(editor)).toHaveLength(0);
	});

	test("params are checked against the shape", () => {
		const editor = setup();
		const code = (input: Record<string, unknown>) => {
			const result = call(editor, "add_graphic", {
				shape: "speech-bubble",
				start: 0,
				duration: 1,
				...input,
			});
			return result.ok ? "ok" : result.error.code;
		};
		expect(code({ params: { tail: "sideways" } })).toBe("INVALID_INPUT");
		expect(code({ params: { strokeWidth: 99 } })).toBe("INVALID_INPUT");
		expect(code({ params: { fill: "red" } })).toBe("INVALID_INPUT");
		expect(code({ params: { thickness: 5 } })).toBe("INVALID_INPUT");
		expect(code({ shape: "hexagon" })).toBe("INVALID_INPUT");
		expect(code({ trackId: "text-0" })).toBe("CONFLICT");
		expect(graphics(editor)).toHaveLength(0);
		expect(code({ params: { style: "thought", tail: "top-right" } })).toBe(
			"ok",
		);
	});

	test("update_graphic restyles several graphics in one step and rejects non-graphics", () => {
		const editor = setup();
		const ids = ["arrow", "speech-bubble"].map((shape, index) => {
			const result = call(editor, "add_graphic", {
				shape,
				start: index * 2,
				duration: 2,
			});
			return (result as { output: { id: string } }).output.id;
		});
		const revision = editor.command.getRevision();
		const updated = call(editor, "update_graphic", {
			clipIds: [ids[0]],
			params: { heads: "none", dashed: true },
			rotation: 90,
		});
		expect(updated).toMatchObject({
			ok: true,
			output: {
				clips: [
					{
						params: { heads: "none", dashed: true },
						transform: { rotate: 90 },
					},
				],
			},
		});
		expect(editor.command.getRevision()).toBe(revision + 1);
		// Unknown for a bubble → nothing changes, not even the arrow.
		expect(
			call(editor, "update_graphic", {
				clipIds: ids,
				params: { heads: "end" },
			}),
		).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
		expect(
			call(editor, "update_graphic", { clipIds: ["t1"], rotation: 5 }),
		).toMatchObject({ ok: false, error: { code: "UNSUPPORTED" } });
		expect(
			call(editor, "update_graphic", { clipIds: [ids[0]], rotation: 90 }),
		).toMatchObject({ ok: true, changed: false });
		editor.command.undo();
		expect(
			graphics(editor).find((element) => element.id === ids[0]),
		).toMatchObject({
			params: { heads: "end", dashed: false },
			transform: { rotate: 0 },
		});
	});
});
