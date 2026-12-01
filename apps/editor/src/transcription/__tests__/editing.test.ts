import { expect, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import {
	setupEditor,
	videoClip,
	audioClip,
	textClip,
	spans,
	tracksOf,
} from "@/agent/__tests__/fixtures";
import type { MediaAsset } from "@/media/types";
import { useEditPlanStore } from "@/agent/plans/store";
import {
	createTranscriptDeletionPlan,
	transcriptDeletionRanges,
} from "../editing";
import {
	mapSourceTranscript,
	type MappedTranscriptWord,
} from "../source-mapping";
import { SOURCE_TRANSCRIPT_VERSION, type SourceTranscript } from "../source";

const asset: MediaAsset = {
	id: "media-video",
	type: "video",
	name: "recording.webm",
	hasAudio: true,
	file: new File(["audio"], "recording.webm"),
};
const transcript: SourceTranscript = {
	id: "source",
	version: 1,
	projectId: "project-test",
	mediaId: asset.id,
	mediaHash: "a".repeat(64),
	modelId: "whisper-tiny",
	model: "test-model",
	modelVersion: SOURCE_TRANSCRIPT_VERSION,
	language: "ko",
	duration: 3,
	text: "처음 가운데 마지막",
	words: [
		{ text: "처음", start: 0.2, end: 0.5 },
		{ text: " 가운데", start: 1.5, end: 1.8 },
		{ text: " 마지막", start: 2.5, end: 2.8 },
	],
	createdAt: new Date().toISOString(),
};

test("deletion groups consecutive selected words, isolates repeated clips and rejects missing mappings", () => {
	const words: MappedTranscriptWord[] = [0, 1, 2].map((index) => ({
		text: "word",
		start: index,
		end: index + 0.3,
		sourceStart: index,
		sourceEnd: index + 0.3,
		wordIndex: index,
		elementId: "chosen",
		trackId: "main",
	}));
	words.push({ ...words[0], elementId: "repeat", start: 5, end: 5.3 });
	expect(
		transcriptDeletionRanges({
			words,
			elementId: "chosen",
			wordIndexes: [0, 1, 1],
		}),
	).toEqual([{ start: 0, end: 1.3 }]);
	expect(
		transcriptDeletionRanges({
			words,
			elementId: "chosen",
			wordIndexes: [0, 2],
		}),
	).toEqual([
		{ start: 0, end: 0.3 },
		{ start: 2, end: 2.3 },
	]);
	expect(() =>
		transcriptDeletionRanges({ words, elementId: "chosen", wordIndexes: [99] }),
	).toThrow("no longer match");
	expect(() =>
		transcriptDeletionRanges({ words, elementId: "chosen", wordIndexes: [] }),
	).toThrow("Select");
});

test("transcript deletion previews without mutation, removes the same ranges across A/V/text, and restores in one step", () => {
	useEditPlanStore.getState().clear();
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 3 })],
		audio: [[audioClip({ id: "a", start: 0, duration: 3 })]],
		text: [
			[textClip({ id: "t", start: 0, duration: 3, content: "기존 자막" })],
		],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const registry = createDefaultAgentToolRegistry();
	const before = tracksOf(editor);
	const revision = editor.command.getRevision();
	try {
		const planId = createTranscriptDeletionPlan({
			editor,
			asset,
			transcript,
			elementId: "v",
			wordIndexes: [0, 1],
			title: "삭제",
			rationale: "선택 단어",
		});
		expect(tracksOf(editor)).toEqual(before);
		expect(editor.command.getRevision()).toBe(revision);
		expect(
			registry.execute({
				editor,
				call: { name: "apply_edit_plan", input: { planId } },
			}).ok,
		).toBe(true);
		expect(editor.command.getRevision()).toBe(revision + 1);
		for (const elements of [
			tracksOf(editor).main.elements,
			tracksOf(editor).audio[0].elements,
			tracksOf(editor).overlay[0].elements,
		])
			expect(spans(elements)).toEqual([
				[0, 0.2],
				[0.2, 1.4],
			]);
		expect(
			mapSourceTranscript({ tracks: tracksOf(editor), asset, transcript }).map(
				(word) => word.wordIndex,
			),
		).toEqual([2]);
		expect(
			registry.execute({
				editor,
				call: { name: "rollback_edit_plan", input: { planId } },
			}).ok,
		).toBe(true);
		expect(tracksOf(editor)).toEqual(before);
		expect(
			mapSourceTranscript({ tracks: tracksOf(editor), asset, transcript }),
		).toHaveLength(3);
	} finally {
		media.mockRestore();
		useEditPlanStore.getState().clear();
	}
});

test("separate ranges apply rightmost first; stale previews and unsafe rollback preserve later edits", () => {
	useEditPlanStore.getState().clear();
	const editor = setupEditor({
		main: [videoClip({ id: "v", start: 0, duration: 3 })],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const registry = createDefaultAgentToolRegistry();
	const run = (name: string, planId: string) =>
		registry.execute({ editor, call: { name, input: { planId } } });
	const create = () =>
		createTranscriptDeletionPlan({
			editor,
			asset,
			transcript,
			elementId: "v",
			wordIndexes: [0, 2],
			title: "삭제",
			rationale: "선택 단어",
		});
	try {
		const stale = create();
		const scene = editor.scenes.getActiveScene();
		editor.scenes.initializeScenes({
			scenes: [{ ...scene, id: "another-scene" }],
			currentSceneId: "another-scene",
		});
		expect(run("apply_edit_plan", stale)).toMatchObject({
			ok: false,
			error: { code: "NOT_FOUND" },
		});
		expect(
			registry.execute({
				editor,
				call: { name: "list_edit_plans", input: {} },
			}),
		).toMatchObject({ ok: true, output: { plans: [] } });
		editor.scenes.initializeScenes({
			scenes: [scene],
			currentSceneId: scene.id,
		});
		registry.execute({
			editor,
			call: {
				name: "add_text",
				input: { text: "유지", start: 0, duration: 1 },
			},
		});
		expect(run("apply_edit_plan", stale)).toMatchObject({
			ok: false,
			error: { code: "STALE_REVISION" },
		});
		const planId = create();
		const plan = useEditPlanStore
			.getState()
			.plans.find((plan) => plan.id === planId);
		expect(plan?.steps.map((step) => step.input.start)).toEqual([2.5, 0.2]);
		expect(run("apply_edit_plan", planId).ok).toBe(true);
		expect(spans(tracksOf(editor).main.elements)).toEqual([
			[0, 0.2],
			[0.2, 2.2],
			[2.2, 2.4],
		]);
		registry.execute({
			editor,
			call: {
				name: "add_text",
				input: { text: "나중 편집", start: 0, duration: 1 },
			},
		});
		const before = tracksOf(editor);
		expect(run("rollback_edit_plan", planId)).toMatchObject({
			ok: false,
			error: { code: "CONFLICT" },
		});
		expect(tracksOf(editor)).toEqual(before);
	} finally {
		media.mockRestore();
		useEditPlanStore.getState().clear();
	}
});
