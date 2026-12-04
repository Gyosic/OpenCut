import { expect, test } from "bun:test";
import {
	setupEditor,
	videoClip,
	audioClip,
	tracksOf,
	spans,
} from "@/agent/__tests__/fixtures";
import { createDefaultAgentToolRegistry } from "@/agent";
import { useEditPlanStore } from "@/agent/plans/store";
import {
	analyzeTimelineSilence,
	createSilenceRemovalPlan,
	findSilenceRanges,
} from "../silence";

const signal = () => new AbortController().signal;
const settings = {
	sampleRate: 1000,
	signal: signal(),
	thresholdDb: -40,
	minSilence: 0.5,
	padding: 0.1,
};
test("RMS silence combines 20ms windows, rejects short pauses and preserves speech padding", async () => {
	const samples = new Float32Array(4000).fill(0.5);
	samples.fill(0, 0, 1000);
	samples.fill(0, 1500, 1700);
	samples.fill(0, 2000, 3000);
	samples.fill(0, 3500);
	expect(await findSilenceRanges({ ...settings, samples })).toEqual([
		{ start: 0, end: 0.9 },
		{ start: 2.1, end: 2.9 },
		{ start: 3.6, end: 4 },
	]);
});
test("RMS threshold and cancellation are explicit; invalid settings/samples cannot produce deletion candidates", async () => {
	expect(
		await findSilenceRanges({
			...settings,
			samples: new Float32Array(1000).fill(0.02),
		}),
	).toEqual([]);
	expect(
		await findSilenceRanges({
			...settings,
			samples: new Float32Array(1000).fill(0.001),
		}),
	).toEqual([{ start: 0, end: 1 }]);
	await expect(
		findSilenceRanges({ ...settings, samples: new Float32Array([Number.NaN]) }),
	).rejects.toThrow("Invalid audio");
	await expect(
		findSilenceRanges({
			...settings,
			samples: new Float32Array(1000),
			minSilence: 0,
		}),
	).rejects.toThrow("settings");
	const controller = new AbortController();
	controller.abort();
	await expect(
		findSilenceRanges({
			...settings,
			signal: controller.signal,
			samples: new Float32Array(1000),
		}),
	).rejects.toMatchObject({ name: "AbortError" });
});
test("silence analysis snapshots the timeline and rejects edits made during audio extraction", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 3 })],
	});
	await expect(
		analyzeTimelineSilence({
			editor,
			signal: signal(),
			thresholdDb: -40,
			minSilence: 0.5,
			padding: 0.1,
			extractAudio: async () => {
				editor.timeline.updateElements({
					updates: [
						{ trackId: "main", elementId: "v", patch: { name: "edited" } },
					],
				});
				return new Blob();
			},
			decode: async () => ({
				samples: new Float32Array(16_000),
				sampleRate: 16_000,
			}),
		}),
	).rejects.toMatchObject({ code: "STALE_REVISION" });
	expect(tracksOf(editor).main.elements[0].name).toBe("edited");
});
test("silence range review leaves state intact, synchronizes selected removals and supports one-step restoration", () => {
	useEditPlanStore.getState().clear();
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 4 })],
		audio: [[audioClip({ id: "a", start: 0, duration: 4 })]],
	});
	const before = tracksOf(editor);
	const analysis = {
		projectId: "project-test",
		sceneId: "scene-main",
		revision: editor.command.getRevision(),
		ranges: [
			{ start: 1, end: 2 },
			{ start: 3, end: 4 },
		],
	};
	const options = {
		editor,
		analysis,
		selected: [0],
		title: "무음 제거",
		rationale: "RMS",
	};
	const planId = createSilenceRemovalPlan(options);
	expect(tracksOf(editor)).toEqual(before);
	const registry = createDefaultAgentToolRegistry();
	expect(
		registry.execute({
			editor,
			call: { name: "apply_edit_plan", input: { planId } },
		}).ok,
	).toBe(true);
	expect(spans(tracksOf(editor).main.elements)).toEqual([
		[0, 1],
		[1, 3],
	]);
	expect(spans(tracksOf(editor).audio[0].elements)).toEqual([
		[0, 1],
		[1, 3],
	]);
	expect(() => createSilenceRemovalPlan(options)).toThrow("Timeline changed");
	expect(
		registry.execute({
			editor,
			call: { name: "rollback_edit_plan", input: { planId } },
		}).ok,
	).toBe(true);
	expect(tracksOf(editor)).toEqual(before);
	useEditPlanStore.getState().clear();
});
