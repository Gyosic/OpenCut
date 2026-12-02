import { beforeEach, describe, expect, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	setupEditor,
	t,
	textClip,
	tracksOf,
	videoClip,
} from "@/agent/__tests__/fixtures";
import type { TextElement, TimelineElement, VideoElement } from "@/timeline";
import {
	MAX_STYLE_PRESETS,
	StylePresetLibrary,
	resetStylePresets,
	stylePresets,
} from "../library";
import { capturePreset, groupsForType, presetPatch } from "../style-presets";

const styled = (): TextElement => ({
	...textClip({ id: "title", start: 0, duration: 2, content: "제목" }),
	fontSize: 96,
	fontFamily: "Noto Sans KR",
	color: "#ffcc00",
	fontWeight: "bold",
	background: {
		enabled: true,
		color: "#000000",
		paddingX: 20,
		cornerRadius: 12,
	},
	opacity: 0.9,
	transform: {
		scaleX: 1.2,
		scaleY: 1.2,
		position: { x: 0, y: 400 },
		rotate: 0,
	},
	effects: [
		{ id: "e1", type: "blur", enabled: true, params: { intensity: 4 } },
	],
});

function memory() {
	const values = new Map<string, string>();
	return {
		values,
		storage: {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => {
				values.set(key, value);
			},
		},
	};
}

describe("style presets (T5.5)", () => {
	beforeEach(() => resetStylePresets(new StylePresetLibrary()));

	test("capture copies style, never content or timing", () => {
		const preset = capturePreset({
			element: styled(),
			name: "Title",
			id: "p1",
		});
		expect(Object.keys(preset.groups)).toEqual(["text", "look", "transform"]);
		expect(preset.groups.text).toMatchObject({
			fontSize: 96,
			fontFamily: "Noto Sans KR",
			fontWeight: "bold",
		});
		expect(JSON.stringify(preset)).not.toContain("제목");
		expect(preset.groups.look?.effects).toEqual([
			{ type: "blur", enabled: true, params: { intensity: 4 } },
		]);
		const video: VideoElement = {
			...videoClip({ id: "v", start: 0, duration: 4 }),
			volume: -6,
			fadeIn: t(0.5),
		};
		expect(
			capturePreset({
				element: video,
				name: "Voice",
				id: "p2",
				groups: ["audio"],
			}).groups,
		).toEqual({
			audio: { volume: -6, muted: false, fadeIn: 0.5, fadeOut: 0 },
		});
		expect(() =>
			capturePreset({ element: video, name: "x", id: "p3", groups: ["text"] }),
		).toThrow("no text");
		expect(groupsForType("audio")).toEqual(["audio"]);
		expect(groupsForType("graphic")).toEqual(["look", "transform"]);
	});

	test("applying replaces effects with fresh ids and drops their keyframes only", () => {
		const preset = capturePreset({
			element: styled(),
			name: "Title",
			id: "p1",
		});
		const target: VideoElement = {
			...videoClip({ id: "v", start: 0, duration: 4 }),
			effects: [{ id: "old", type: "mosaic", enabled: true, params: {} }],
			animations: {
				bindings: {
					"effects.old.params.x": {
						path: "effects.old.params.x",
						kind: "number",
						components: [{ key: "value", channelId: "c1" }],
					},
					opacity: {
						path: "opacity",
						kind: "number",
						components: [{ key: "value", channelId: "c2" }],
					},
				},
				channels: {
					c1: { kind: "scalar", keys: [] },
					c2: { kind: "scalar", keys: [] },
				},
			} as unknown as VideoElement["animations"],
		};
		let n = 0;
		const { patch, applied } = presetPatch({
			preset,
			element: target,
			makeId: () => `new${++n}`,
		});
		expect(applied).toEqual(["look", "transform"]);
		expect(patch).toMatchObject({
			opacity: 0.9,
			effects: [{ id: "new1", type: "blur" }],
		});
		expect(Object.keys(patch.animations?.bindings ?? {})).toEqual(["opacity"]);
		expect(Object.keys(patch.animations?.channels ?? {})).toEqual(["c2"]);
		expect("fontSize" in patch).toBe(false);
	});

	test("the library replaces by name, caps its size and skips corrupt entries", () => {
		const { storage, values } = memory();
		const library = new StylePresetLibrary(storage);
		const first = library.save({
			preset: capturePreset({ element: styled(), name: "Title", id: "a" }),
		});
		const again = library.save({
			preset: capturePreset({
				element: styled(),
				name: "title",
				id: "b",
				groups: ["text"],
			}),
		});
		expect(again).toMatchObject({
			replaced: true,
			preset: { id: first.preset.id },
		});
		expect(
			library.list().map((preset) => [preset.id, Object.keys(preset.groups)]),
		).toEqual([["a", ["text"]]]);
		// A fresh library reads what was stored; a broken entry is skipped.
		const stored = JSON.parse(values.get("opencut-style-presets-v1") as string);
		values.set(
			"opencut-style-presets-v1",
			JSON.stringify([...stored, { id: "bad", name: "" }]),
		);
		const reread = new StylePresetLibrary(storage);
		expect(reread.list().map((preset) => preset.name)).toEqual(["title"]);
		for (let index = 1; index < MAX_STYLE_PRESETS; index++)
			reread.save({
				preset: capturePreset({
					element: styled(),
					name: `P${index}`,
					id: `id${index}`,
				}),
			});
		expect(() =>
			reread.save({
				preset: capturePreset({ element: styled(), name: "one more", id: "z" }),
			}),
		).toThrow(RangeError);
		expect(reread.remove({ id: "a" })).toBe(true);
		expect(reread.list()).toHaveLength(MAX_STYLE_PRESETS - 1);
	});

	test("AI saves and applies a style to several clips in one undo step", () => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 4 })],
			text: [
				[styled()],
				[
					textClip({ id: "sub1", start: 0, duration: 1, content: "하나" }),
					textClip({ id: "sub2", start: 1, duration: 1, content: "둘" }),
				],
			],
		});
		const registry = createDefaultAgentToolRegistry();
		const call = (name: string, input: unknown) =>
			registry.execute({ editor, call: { name, input } }) as {
				ok: boolean;
				changed?: boolean;
				output: Record<string, unknown>;
				error?: { code: string; message: string };
			};
		const saved = call("save_style_preset", { clipId: "title", name: "Title" });
		expect(saved).toMatchObject({
			ok: true,
			output: { name: "Title", groups: ["text", "look", "transform"] },
		});
		expect(call("list_style_presets", {}).output.presets).toHaveLength(1);

		const element = <T extends TimelineElement = TextElement>(id: string) =>
			[
				...tracksOf(editor).overlay.flatMap<TimelineElement>(
					(track) => track.elements,
				),
				...tracksOf(editor).main.elements,
			].find((item) => item.id === id) as T;
		const revision = editor.command.getRevision();
		// A video clip cannot take a text-only style: the whole call fails, nothing changes.
		expect(
			call("apply_style_preset", {
				preset: "title",
				clipIds: ["sub1", "v1"],
				groups: ["text"],
			}).error?.code,
		).toBe("UNSUPPORTED");
		expect(editor.command.getRevision()).toBe(revision);

		const applied = call("apply_style_preset", {
			preset: "Title",
			clipIds: ["sub1", "sub2", "v1"],
		});
		expect(applied).toMatchObject({ ok: true, changed: true });
		expect(editor.command.getRevision()).toBe(revision + 1);
		expect(element("sub1")).toMatchObject({
			content: "하나",
			fontSize: 96,
			color: "#ffcc00",
			opacity: 0.9,
		});
		expect(element("sub2").transform.position).toEqual({ x: 0, y: 400 });
		expect(
			element<VideoElement>("v1").effects?.map((effect) => effect.type),
		).toEqual(["blur"]);
		expect(element("sub2").startTime).toBe(t(1));
		expect(
			call("apply_style_preset", { preset: "Title", clipIds: ["sub1"] }),
		).toMatchObject({
			ok: true,
			changed: false,
		});
		editor.command.undo();
		expect(element("sub1")).toMatchObject({ fontSize: 48, color: "#ffffff" });
		expect(element<VideoElement>("v1").effects ?? []).toEqual([]);

		expect(
			call("apply_style_preset", { preset: "nope", clipIds: ["sub1"] }).error
				?.code,
		).toBe("NOT_FOUND");
		expect(
			call("save_style_preset", { clipId: "v1", name: "x", groups: ["text"] })
				.error?.code,
		).toBe("UNSUPPORTED");
		expect(call("delete_style_preset", { preset: "Title" })).toMatchObject({
			ok: true,
		});
		expect(stylePresets().list()).toEqual([]);
	});
});
