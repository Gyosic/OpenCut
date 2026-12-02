import { describe, expect, test } from "bun:test";
import { SplitElementsCommand } from "@/commands/timeline";
import { createDefaultAgentToolRegistry } from "..";
import type { AgentToolResult } from "../types";
import {
	audioClip,
	setupEditor,
	t,
	textClip,
	tracksOf,
	videoClip,
} from "./fixtures";

const registry = createDefaultAgentToolRegistry();

function setup() {
	return setupEditor({
		main: [
			videoClip({ id: "v1", start: 0, duration: 4 }),
			videoClip({ id: "v2", start: 4, duration: 4 }),
			videoClip({ id: "v3", start: 8, duration: 2 }),
		],
		audio: [[audioClip({ id: "a1", start: 0, duration: 4 })]],
		text: [[textClip({ id: "t1", start: 0, duration: 2, content: "hi" })]],
	});
}

const call = (
	editor: ReturnType<typeof setup>,
	name: string,
	input: Record<string, unknown>,
): AgentToolResult => registry.execute({ editor, call: { name, input } });

const transitionOf = (editor: ReturnType<typeof setup>, id: string) => {
	const element = tracksOf(editor).main.elements.find((e) => e.id === id);
	return element && "transitionIn" in element
		? element.transitionIn
		: undefined;
};

describe("set_transition (T4.4)", () => {
	test("sets crossfades on several clips in one undo step and reports them", () => {
		const editor = setup();
		const result = call(editor, "set_transition", {
			clipIds: ["v2", "v3"],
			type: "crossfade",
			duration: 1,
		});
		expect(result).toMatchObject({ ok: true, changed: true });
		expect(transitionOf(editor, "v2")).toEqual({
			type: "crossfade",
			duration: t(1),
		});
		expect(transitionOf(editor, "v3")?.type).toBe("crossfade");
		expect(JSON.stringify(call(editor, "get_timeline", {}))).toContain(
			'"transitionIn":{"type":"crossfade","duration":1}',
		);
		expect(
			call(editor, "set_transition", {
				clipIds: ["v2"],
				type: "crossfade",
				duration: 1,
			}),
		).toMatchObject({ ok: true, changed: false });

		call(editor, "set_transition", { clipIds: ["v2"], type: "dip" });
		expect(transitionOf(editor, "v2")).toEqual({
			type: "dip",
			duration: t(0.5),
		});
		call(editor, "set_transition", { clipIds: ["v2"], type: "none" });
		expect(transitionOf(editor, "v2")).toBeUndefined();

		editor.command.undo();
		expect(transitionOf(editor, "v2")?.type).toBe("dip");
		editor.command.undo();
		editor.command.undo();
		expect(transitionOf(editor, "v2")).toBeUndefined();
		expect(transitionOf(editor, "v3")).toBeUndefined();
	});

	test("rejects impossible transitions without changing anything", () => {
		const editor = setup();
		const code = (input: Record<string, unknown>) => {
			const result = call(editor, "set_transition", {
				clipIds: ["v2"],
				type: "crossfade",
				...input,
			});
			return result.ok ? (result.changed ? "ok" : "noop") : result.error.code;
		};
		// v1 has nothing before it to crossfade from; a dip fades it in.
		expect(code({ clipIds: ["v1"] })).toBe("CONFLICT");
		expect(code({ clipIds: ["v2", "a1"] })).toBe("UNSUPPORTED");
		expect(code({ clipIds: ["t1"] })).toBe("UNSUPPORTED");
		expect(code({ clipIds: ["v3"], duration: 3 })).toBe("OUT_OF_RANGE");
		expect(code({ duration: 9 })).toBe("INVALID_INPUT");
		expect(code({ clipIds: ["nope"] })).toBe("NOT_FOUND");
		expect(code({ type: "none" })).toBe("noop");
		for (const id of ["v1", "v2", "v3"])
			expect(transitionOf(editor, id)).toBeUndefined();
		expect(code({ clipIds: ["v1"], type: "dip" })).toBe("ok");
	});

	test("splitting keeps the transition on the left part only", () => {
		const editor = setup();
		call(editor, "set_transition", { clipIds: ["v2"], type: "crossfade" });
		editor.command.execute({
			command: new SplitElementsCommand({
				elements: [{ trackId: "main", elementId: "v2" }],
				splitTime: t(6),
			}),
		});
		const parts = tracksOf(editor).main.elements.filter(
			(element) => element.startTime >= t(4) && element.startTime < t(8),
		);
		expect(parts).toHaveLength(2);
		const [left, right] = parts.sort((a, b) => a.startTime - b.startTime);
		expect("transitionIn" in left && left.transitionIn?.type).toBe("crossfade");
		expect("transitionIn" in right && right.transitionIn).toBeFalsy();
	});
});
