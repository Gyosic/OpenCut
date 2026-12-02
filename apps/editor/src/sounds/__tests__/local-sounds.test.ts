import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import { setupEditor, tracksOf, videoClip } from "@/agent/__tests__/fixtures";
import type { AgentToolResult } from "@/agent/types";
import { storageService } from "@/services/storage/service";
import type { AudioElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { buildSoundEffectCommand, soundEffectAssetName } from "../local/insert";
import {
	encodeWav,
	LOCAL_SOUND_EFFECTS,
	renderLocalSoundEffect,
	SFX_SAMPLE_RATE,
	searchLocalSoundEffects,
} from "../local/synth";

const registry = createDefaultAgentToolRegistry();
const spies: Array<{ mockRestore: () => void }> = [];
beforeAll(() => {
	spies.push(
		spyOn(storageService, "saveMediaAsset").mockResolvedValue(undefined),
		spyOn(storageService, "deleteMediaAsset").mockResolvedValue(undefined),
	);
});
afterAll(() => {
	for (const spy of spies) spy.mockRestore();
});

const rms = (samples: Float32Array, from = 0, to = samples.length) => {
	let sum = 0;
	for (let i = from; i < to; i++) sum += samples[i] * samples[i];
	return Math.sqrt(sum / Math.max(1, to - from));
};

describe("built-in sound effects (T4.6)", () => {
	test("every effect renders deterministic, audible, peak-normalized audio of its length", () => {
		expect(LOCAL_SOUND_EFFECTS.length).toBeGreaterThanOrEqual(12);
		for (const effect of LOCAL_SOUND_EFFECTS) {
			const samples = renderLocalSoundEffect({ id: effect.id });
			expect(samples.length).toBe(
				Math.round(effect.duration * SFX_SAMPLE_RATE),
			);
			let peak = 0;
			for (const value of samples) {
				expect(Number.isFinite(value)).toBe(true);
				peak = Math.max(peak, Math.abs(value));
			}
			expect(peak).toBeCloseTo(10 ** (-3 / 20), 2);
			expect(rms(samples)).toBeGreaterThan(0.005);
			// Ends silent: no click when the clip stops.
			expect(Math.abs(samples[samples.length - 1])).toBeLessThan(1e-6);
			expect(renderLocalSoundEffect({ id: effect.id })).toEqual(samples);
		}
		expect(() => renderLocalSoundEffect({ id: "nope" })).toThrow();
	});

	test("effects sound different: a whoosh peaks mid-way, a ding starts loud and decays", () => {
		const whoosh = renderLocalSoundEffect({ id: "whoosh" });
		const quarter = whoosh.length / 4;
		expect(rms(whoosh, 1.5 * quarter, 2.5 * quarter)).toBeGreaterThan(
			3 * rms(whoosh, 0, quarter / 4),
		);
		const ding = renderLocalSoundEffect({ id: "ding" });
		const tenth = Math.round(ding.length / 10);
		expect(rms(ding, 0, tenth)).toBeGreaterThan(
			5 * rms(ding, 8 * tenth, 9 * tenth),
		);
	});

	test("search covers names and Korean keywords; WAV header is valid", () => {
		expect(searchLocalSoundEffects({ query: "" })).toHaveLength(
			LOCAL_SOUND_EFFECTS.length,
		);
		expect(
			searchLocalSoundEffects({ query: "WHOOSH" }).map((e) => e.id),
		).toEqual(["whoosh"]);
		expect(
			searchLocalSoundEffects({ query: "카메라" }).map((e) => e.id),
		).toEqual(["shutter"]);
		expect(searchLocalSoundEffects({ query: "zzz" })).toEqual([]);
		const bytes = encodeWav({
			samples: new Float32Array([0, 1, -1]),
			sampleRate: 8000,
		});
		const view = new DataView(bytes.buffer);
		expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
		expect(view.getUint32(24, true)).toBe(8000);
		expect(view.getUint32(40, true)).toBe(6);
		expect(view.getInt16(46, true)).toBe(32767);
		expect(view.getInt16(48, true)).toBe(-32768);
	});
});

describe("inserting built-in effects (T4.6)", () => {
	const setup = () =>
		setupEditor({ main: [videoClip({ id: "v1", start: 0, duration: 10 })] });
	const sfxClips = (editor: ReturnType<typeof setup>) =>
		tracksOf(editor).audio.flatMap((track) => track.elements) as AudioElement[];
	const call = (
		editor: ReturnType<typeof setup>,
		name: string,
		input: Record<string, unknown>,
	): AgentToolResult => registry.execute({ editor, call: { name, input } });

	test("adds the WAV and the clip as one undo step, and reuses the asset next time", () => {
		const editor = setup();
		const built = buildSoundEffectCommand({
			editor,
			effectId: "pop",
			start: (2 * TICKS_PER_SECOND) as never,
		});
		if (!built) throw new Error("not built");
		editor.command.execute({ command: built.command });
		const [clip] = sfxClips(editor);
		expect(clip).toMatchObject({
			type: "audio",
			sourceType: "upload",
			name: "Pop",
		});
		expect(Number(clip.startTime)).toBe(2 * TICKS_PER_SECOND);
		const asset = editor.media
			.getAssets()
			.find(
				(candidate) => candidate.id === (clip as { mediaId: string }).mediaId,
			);
		expect(asset).toMatchObject({
			type: "audio",
			name: "SFX Pop.wav",
			duration: 0.15,
		});
		expect(asset?.file.size).toBe(44 + Math.round(0.15 * SFX_SAMPLE_RATE) * 2);

		editor.command.undo();
		expect(sfxClips(editor)).toHaveLength(0);
		expect(editor.media.getAssets()).toHaveLength(0);
		editor.command.redo();
		expect(sfxClips(editor)).toHaveLength(1);

		const again = buildSoundEffectCommand({
			editor,
			effectId: "pop",
			start: (5 * TICKS_PER_SECOND) as never,
		});
		if (!again) throw new Error("not built");
		editor.command.execute({ command: again.command });
		expect(
			editor.media
				.getAssets()
				.filter(
					(candidate) =>
						candidate.name === soundEffectAssetName({ effect: again.effect }),
				),
		).toHaveLength(1);
		expect(
			new Set(sfxClips(editor).map((c) => (c as { mediaId: string }).mediaId))
				.size,
		).toBe(1);
		expect(
			buildSoundEffectCommand({ editor, effectId: "nope", start: 0 as never }),
		).toBeNull();
	});

	test("agent tools list and add effects, with failure codes and undo", () => {
		const editor = setup();
		const listed = call(editor, "list_sound_effects", { query: "타자" });
		expect(listed).toMatchObject({
			ok: true,
			output: { effects: [{ id: "typing", category: "foley" }] },
		});
		const added = call(editor, "add_sound_effect", {
			effectId: "whoosh",
			start: 1,
			volumeDb: -6,
		});
		expect(added).toMatchObject({
			ok: true,
			changed: true,
			output: { type: "audio", start: 1, end: 1.8, name: "Whoosh" },
		});
		const trackId = (added as { output: { trackId: string } }).output.trackId;
		expect(sfxClips(editor)[0].volume).toBe(-6);

		expect(
			call(editor, "add_sound_effect", { effectId: "laser", start: 0 }),
		).toMatchObject({
			ok: false,
			error: { code: "INVALID_INPUT" },
		});
		expect(
			call(editor, "add_sound_effect", {
				effectId: "pop",
				start: 1.5,
				trackId,
			}),
		).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
		expect(
			call(editor, "add_sound_effect", {
				effectId: "pop",
				start: 1,
				trackId: "main",
			}),
		).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
		expect(
			call(editor, "add_sound_effect", {
				effectId: "pop",
				start: 1,
				trackId: "nope",
			}),
		).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
		// Failed calls left no asset or clip behind.
		expect(editor.media.getAssets()).toHaveLength(1);
		expect(sfxClips(editor)).toHaveLength(1);

		expect(
			call(editor, "add_sound_effect", { effectId: "pop", start: 3, trackId }),
		).toMatchObject({ ok: true, output: { trackId } });
		expect(call(editor, "undo", {})).toMatchObject({ ok: true });
		expect(sfxClips(editor)).toHaveLength(1);
		expect(editor.media.getAssets()).toHaveLength(1);
	});
});
