import { describe, expect, test } from "bun:test";
import { AddTrackCommand, DeleteElementsCommand } from "@/commands/timeline";
import {
	AgentNoChange,
	AgentTransactionCommand,
	createDefaultAgentToolRegistry,
} from "@/agent";
import {
	audioClip,
	setupEditor,
	spans,
	t,
	textClip,
	tracksOf,
	videoClip,
} from "./fixtures";

const registry = createDefaultAgentToolRegistry();

function okOutput(result: ReturnType<typeof registry.execute>) {
	if (!result.ok) {
		throw new Error(
			`${result.tool} failed: ${result.error.code} ${result.error.message}`,
		);
	}
	return result.output as Record<string, unknown>;
}

describe("AgentTransactionCommand", () => {
	test("rolls back already-executed steps when a later step throws", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const before = tracksOf(editor);
		const revision = editor.command.getRevision();

		const command = new AgentTransactionCommand({
			label: "failing",
			body: (tx) => {
				tx.run(
					new DeleteElementsCommand({
						elements: [{ trackId: "main", elementId: "v1" }],
					}),
				);
				throw new Error("boom");
			},
		});

		expect(() => editor.command.execute({ command })).toThrow("boom");
		expect(tracksOf(editor)).toBe(before);
		expect(editor.command.canUndo()).toBe(false);
		expect(editor.command.getRevision()).toBe(revision);
	});

	test("a body that changes nothing is not recorded", () => {
		const editor = setupEditor();
		const command = new AgentTransactionCommand({
			label: "noop",
			body: () => {},
		});
		expect(() => editor.command.execute({ command })).toThrow(AgentNoChange);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("is one undo step and redo re-applies it", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const command = new AgentTransactionCommand({
			label: "two steps",
			body: (tx) => {
				tx.run(new AddTrackCommand("text"));
				tx.run(
					new DeleteElementsCommand({
						elements: [{ trackId: "main", elementId: "v1" }],
					}),
				);
			},
		});
		editor.command.execute({ command });
		expect(tracksOf(editor).main.elements).toHaveLength(0);

		editor.command.undo();
		expect(tracksOf(editor).main.elements.map((e) => e.id)).toEqual(["v1"]);
		expect(editor.command.canUndo()).toBe(false);

		editor.command.redo();
		expect(tracksOf(editor).main.elements).toHaveLength(0);
	});
});

describe("registry", () => {
	test("exposes JSON schemas for every tool", () => {
		const definitions = registry.definitions();
		const names = definitions.map((definition) => definition.name);
		expect(names).toContain("remove_time_range");
		expect(new Set(names).size).toBe(names.length);
		const split = definitions.find(
			(definition) => definition.name === "split_clip",
		);
		expect(split?.inputSchema.type).toBe("object");
		expect(Object.keys(split?.inputSchema.properties as object)).toEqual([
			"clipId",
			"time",
		]);
	});

	test("rejects unknown tools and invalid input without touching history", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const unknown = registry.execute({
			editor,
			call: { name: "explode", input: {} },
		});
		expect(unknown.ok).toBe(false);
		if (!unknown.ok) expect(unknown.error.code).toBe("UNKNOWN_TOOL");

		const invalid = registry.execute({
			editor,
			call: { name: "split_clip", input: { clipId: "v1", time: "soon" } },
		});
		expect(invalid.ok).toBe(false);
		if (!invalid.ok) expect(invalid.error.code).toBe("INVALID_INPUT");
		expect(editor.command.canUndo()).toBe(false);
	});

	test("reports NO_PROJECT when nothing is open", () => {
		const editor = setupEditor();
		editor.scenes.clearScenes();
		const result = registry.execute({
			editor,
			call: { name: "get_timeline", input: {} },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("NO_PROJECT");
	});

	test("rejects edits planned against a stale revision", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const read = registry.execute({
			editor,
			call: { name: "get_project_state", input: {} },
		});
		const revision = okOutput(read).revision as number;

		// The user edits manually while the model is planning.
		editor.timeline.splitElements({
			elements: [{ trackId: "main", elementId: "v1" }],
			splitTime: t(5),
		});

		const result = registry.execute({
			editor,
			call: { name: "split_clip", input: { clipId: "v1", time: 2 } },
			expectedRevision: revision,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("STALE_REVISION");
	});
});

describe("read tools", () => {
	test("get_timeline describes tracks and clips in seconds", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 4, sourceIn: 1.5 })],
			text: [
				[textClip({ id: "c1", start: 1, duration: 2, content: "안녕하세요" })],
			],
		});
		const output = okOutput(
			registry.execute({ editor, call: { name: "get_timeline", input: {} } }),
		);
		const tracks = output.tracks as Array<Record<string, unknown>>;
		expect(tracks.map((track) => track.role)).toEqual(["overlay", "main"]);
		const [caption] = tracks[0].clips as Array<Record<string, unknown>>;
		expect(caption).toMatchObject({
			id: "c1",
			start: 1,
			end: 3,
			text: "안녕하세요",
		});
		const [video] = tracks[1].clips as Array<Record<string, unknown>>;
		expect(video).toMatchObject({
			id: "v1",
			start: 0,
			duration: 4,
			sourceIn: 1.5,
		});
		expect(output.durationSeconds).toBe(4);
	});
});

describe("edit tools", () => {
	test("split_clip splits inside the clip and undoes in one step", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const output = okOutput(
			registry.execute({
				editor,
				call: { name: "split_clip", input: { clipId: "v1", time: 4 } },
			}),
		);
		expect(output.leftClipId).toBe("v1");
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 4],
			[4, 10],
		]);

		editor.command.undo();
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);
	});

	test("split_clip outside the clip fails with OUT_OF_RANGE", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const result = registry.execute({
			editor,
			call: { name: "split_clip", input: { clipId: "v1", time: 10 } },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("OUT_OF_RANGE");
		expect(editor.command.canUndo()).toBe(false);
	});

	test("remove_time_range cuts every track and keeps audio/video in sync", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
			audio: [[audioClip({ id: "a1", start: 0, duration: 10 })]],
			text: [[textClip({ id: "c1", start: 6, duration: 2, content: "끝" })]],
		});
		const output = okOutput(
			registry.execute({
				editor,
				call: { name: "remove_time_range", input: { start: 2, end: 4 } },
			}),
		);
		expect(output.removedSeconds).toBe(2);

		const tracks = tracksOf(editor);
		expect(spans(tracks.main.elements)).toEqual([
			[0, 2],
			[2, 8],
		]);
		expect(spans(tracks.audio[0].elements)).toEqual([
			[0, 2],
			[2, 8],
		]);
		expect(spans(tracks.overlay[0].elements)).toEqual([[4, 6]]);

		// The right part must resume 2 s later in the source: nothing is lost
		// except the removed range, and the source media is untouched.
		const rightVideo = [...tracks.main.elements].sort(
			(a, b) => a.startTime - b.startTime,
		)[1];
		expect(rightVideo.trimStart).toBe(t(4));

		editor.command.undo();
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);
		expect(spans(tracksOf(editor).audio[0].elements)).toEqual([[0, 10]]);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("remove_time_range is not shifted twice when global ripple is on", () => {
		// A clip after a gap is where the per-track global ripple would shift
		// a second time if agent transactions did not opt out of it.
		const editor = setupEditor({
			audio: [
				[
					audioClip({ id: "a1", start: 0, duration: 10 }),
					audioClip({ id: "a2", start: 12, duration: 2 }),
				],
			],
		});
		editor.command.isRippleEnabled = true;
		okOutput(
			registry.execute({
				editor,
				call: { name: "remove_time_range", input: { start: 2, end: 4 } },
			}),
		);
		expect(spans(tracksOf(editor).audio[0].elements)).toEqual([
			[0, 2],
			[2, 8],
			[10, 12],
		]);
	});

	test("remove_time_range limited to some tracks leaves others alone", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
			audio: [[audioClip({ id: "bgm", start: 0, duration: 10 })]],
		});
		okOutput(
			registry.execute({
				editor,
				call: {
					name: "remove_time_range",
					input: { start: 2, end: 4, trackIds: ["main"] },
				},
			}),
		);
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 2],
			[2, 8],
		]);
		expect(spans(tracksOf(editor).audio[0].elements)).toEqual([[0, 10]]);
	});

	test("remove_time_range over empty space reports no change", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 4 })],
			audio: [[audioClip({ id: "a1", start: 6, duration: 4 })]],
		});
		const result = registry.execute({
			editor,
			call: {
				name: "remove_time_range",
				input: { start: 4.5, end: 5, trackIds: ["main"] },
			},
		});
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.changed).toBe(false);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("delete_clips with ripple closes the gap on that track", () => {
		const editor = setupEditor({
			main: [
				videoClip({ id: "v1", start: 0, duration: 3 }),
				videoClip({ id: "v2", start: 3, duration: 3 }),
				videoClip({ id: "v3", start: 6, duration: 3 }),
			],
		});
		okOutput(
			registry.execute({
				editor,
				call: {
					name: "delete_clips",
					input: { clipIds: ["v2"], ripple: true },
				},
			}),
		);
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 3],
			[3, 6],
		]);
	});

	test("delete_clips with an unknown id fails and changes nothing", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 3 })],
		});
		const result = registry.execute({
			editor,
			call: { name: "delete_clips", input: { clipIds: ["v1", "ghost"] } },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("NOT_FOUND");
		expect(tracksOf(editor).main.elements).toHaveLength(1);
	});

	test("move_clip refuses to overlap another clip", () => {
		const editor = setupEditor({
			audio: [
				[
					audioClip({ id: "a1", start: 0, duration: 3 }),
					audioClip({ id: "a2", start: 5, duration: 3 }),
				],
			],
		});
		const conflict = registry.execute({
			editor,
			call: { name: "move_clip", input: { clipId: "a1", start: 4 } },
		});
		expect(conflict.ok).toBe(false);
		if (!conflict.ok) expect(conflict.error.code).toBe("CONFLICT");

		okOutput(
			registry.execute({
				editor,
				call: { name: "move_clip", input: { clipId: "a1", start: 9 } },
			}),
		);
		expect(spans(tracksOf(editor).audio[0].elements)).toEqual([
			[5, 8],
			[9, 12],
		]);
	});

	test("move_clip rejects incompatible tracks", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 3 })],
			audio: [[audioClip({ id: "a1", start: 0, duration: 3 })]],
		});
		const result = registry.execute({
			editor,
			call: {
				name: "move_clip",
				input: { clipId: "v1", start: 0, trackId: "audio-0" },
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("CONFLICT");
	});

	test("set_clip_speed halves duration and ripples following clips", () => {
		const editor = setupEditor({
			main: [
				videoClip({ id: "v1", start: 0, duration: 4 }),
				videoClip({ id: "v2", start: 4, duration: 2 }),
			],
		});
		okOutput(
			registry.execute({
				editor,
				call: { name: "set_clip_speed", input: { clipId: "v1", rate: 2 } },
			}),
		);
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 2],
			[2, 4],
		]);
		editor.command.undo();
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 4],
			[4, 6],
		]);
	});

	test("set_clip_speed without ripple refuses to overlap", () => {
		const editor = setupEditor({
			main: [
				videoClip({ id: "v1", start: 0, duration: 4 }),
				videoClip({ id: "v2", start: 4, duration: 2 }),
			],
		});
		const result = registry.execute({
			editor,
			call: {
				name: "set_clip_speed",
				input: { clipId: "v1", rate: 0.5, ripple: false },
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("CONFLICT");
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 4],
			[4, 6],
		]);
	});

	test("set_clip_properties validates fields per clip type", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 4 })],
			text: [[textClip({ id: "c1", start: 0, duration: 2, content: "hi" })]],
		});
		const output = okOutput(
			registry.execute({
				editor,
				call: {
					name: "set_clip_properties",
					input: { clipId: "v1", volumeDb: -6, opacity: 0.8, scale: 1.5 },
				},
			}),
		);
		expect(output).toMatchObject({ volumeDb: -6, opacity: 0.8 });

		const unsupported = registry.execute({
			editor,
			call: {
				name: "set_clip_properties",
				input: { clipId: "c1", volumeDb: -3 },
			},
		});
		expect(unsupported.ok).toBe(false);
		if (!unsupported.ok) expect(unsupported.error.code).toBe("UNSUPPORTED");
	});

	test("add_text inserts a Korean caption and update_text restyles it", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const added = okOutput(
			registry.execute({
				editor,
				call: {
					name: "add_text",
					input: {
						text: "자막 테스트",
						start: 1,
						duration: 2,
						color: "#ffffff",
					},
				},
			}),
		);
		expect(added).toMatchObject({
			type: "text",
			start: 1,
			end: 3,
			text: "자막 테스트",
		});

		okOutput(
			registry.execute({
				editor,
				call: {
					name: "update_text",
					input: {
						clipIds: [added.id as string],
						color: "#ffff00",
						backgroundColor: "#000000",
					},
				},
			}),
		);
		const caption = tracksOf(editor).overlay[0].elements[0];
		expect(caption.type).toBe("text");
		if (caption.type === "text") {
			expect(caption.color).toBe("#ffff00");
			expect(caption.background).toMatchObject({
				enabled: true,
				color: "#000000",
			});
			expect(caption.content).toBe("자막 테스트");
		}

		const badColor = registry.execute({
			editor,
			call: {
				name: "update_text",
				input: { clipIds: [added.id], color: "red" },
			},
		});
		expect(badColor.ok).toBe(false);
		if (!badColor.ok) expect(badColor.error.code).toBe("INVALID_INPUT");
	});

	test("remove_track refuses the main track", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 3 })],
		});
		const result = registry.execute({
			editor,
			call: { name: "remove_track", input: { trackId: "main" } },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("UNSUPPORTED");
	});
});

describe("history tools", () => {
	test("undo reverts the last AI edit; manual edits on the result still work", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const split = okOutput(
			registry.execute({
				editor,
				call: { name: "split_clip", input: { clipId: "v1", time: 5 } },
			}),
		);

		// The user manually deletes the AI-created right half: the AI result is
		// ordinary timeline data.
		editor.timeline.deleteElements({
			elements: [{ trackId: "main", elementId: split.rightClipId as string }],
		});
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 5]]);

		okOutput(registry.execute({ editor, call: { name: "undo", input: {} } }));
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 5],
			[5, 10],
		]);
		okOutput(registry.execute({ editor, call: { name: "undo", input: {} } }));
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);

		const nothing = registry.execute({
			editor,
			call: { name: "undo", input: {} },
		});
		expect(nothing.ok).toBe(false);
	});
});

describe("executeEditBatch", () => {
	test("applies several calls as one undo step", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const result = registry.executeEditBatch({
			editor,
			label: "trim and caption",
			calls: [
				{ name: "remove_time_range", input: { start: 0, end: 2 } },
				{ name: "add_text", input: { text: "제목", start: 0, duration: 3 } },
			],
		});
		expect(result.ok).toBe(true);
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 8]]);
		expect(tracksOf(editor).overlay).toHaveLength(1);

		editor.command.undo();
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);
		expect(tracksOf(editor).overlay).toHaveLength(0);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("rolls back everything when one call fails", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const before = tracksOf(editor);
		const result = registry.executeEditBatch({
			editor,
			label: "partially invalid",
			calls: [
				{ name: "remove_time_range", input: { start: 0, end: 2 } },
				{ name: "split_clip", input: { clipId: "ghost", time: 1 } },
			],
		});
		expect(result.ok).toBe(false);
		expect(result.failedIndex).toBe(1);
		expect(result.error?.code).toBe("NOT_FOUND");
		expect(tracksOf(editor)).toBe(before);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("rejects read tools and validates all inputs before running", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const result = registry.executeEditBatch({
			editor,
			label: "bad",
			calls: [
				{ name: "split_clip", input: { clipId: "v1", time: 3 } },
				{ name: "get_timeline", input: {} },
			],
		});
		expect(result.ok).toBe(false);
		expect(result.failedIndex).toBe(1);
		expect(spans(tracksOf(editor).main.elements)).toEqual([[0, 10]]);
	});
});

describe("placement in text and graphic results", () => {
	test("results give the real size and flag text that does not fit the frame", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const small = okOutput(
			registry.execute({
				editor,
				call: {
					name: "add_text",
					input: { text: "TITLE", start: 0, duration: 2, fontSize: 10 },
				},
			}),
		);
		const canvas = editor.project.getActive().settings.canvasSize;
		const style = small.style as { fontSizePx: number };
		expect(style.fontSizePx).toBe(Math.round(10 * (canvas.height / 90)));
		const box = small.box as {
			left: number;
			top: number;
			width: number;
			height: number;
		};
		expect(box.width).toBeGreaterThan(0);
		expect(box.left).toBeGreaterThanOrEqual(0);
		expect(box.left + box.width).toBeLessThanOrEqual(canvas.width);
		expect(small.visiblePercent).toBeUndefined();

		// fontSize as if it were pixels: far bigger than the frame.
		const huge = okOutput(
			registry.execute({
				editor,
				call: {
					name: "add_text",
					input: {
						text: "MOTION DESIGN",
						start: 2,
						duration: 2,
						fontSize: 100,
					},
				},
			}),
		);
		expect(huge.visiblePercent).toBeLessThan(60);

		const timeline = okOutput(
			registry.execute({ editor, call: { name: "get_timeline", input: {} } }),
		) as { tracks: Array<{ clips: Array<Record<string, unknown>> }> };
		const texts = timeline.tracks
			.flatMap((track) => track.clips)
			.filter((clip) => clip.type === "text");
		expect(texts.map((clip) => clip.visiblePercent)).toEqual([
			undefined,
			huge.visiblePercent,
		]);
	});

	test("fontSize above 120 is rejected as a likely pixel value", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const result = registry.execute({
			editor,
			call: {
				name: "add_text",
				input: { text: "BIG", start: 0, duration: 1, fontSize: 200 },
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe("INVALID_INPUT");
	});

	test("graphic scale 1 fills the frame height", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		const canvas = editor.project.getActive().settings.canvasSize;
		const shape = okOutput(
			registry.execute({
				editor,
				call: {
					name: "add_graphic",
					input: { shape: "rectangle", start: 0, duration: 1, scale: 1 },
				},
			}),
		);
		expect((shape.box as { height: number }).height).toBe(canvas.height);
		expect(shape.visiblePercent).toBeUndefined();
	});
});
