import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDefaultAgentToolRegistry } from "@/agent";
import { setupEditor, tracksOf, videoClip } from "@/agent/__tests__/fixtures";
import type { MediaAsset } from "@/media/types";
import * as transcription from "@/transcription/jobs";
import type { SourceTranscript } from "@/transcription/source";
import { mediaTimeToSeconds } from "@/wasm";
import { SuggestionJobs, suggestionJobs } from "../suggestion-jobs";
import {
	complementRanges,
	fillerSuggestions,
	mergeRanges,
	queryTerms,
	removalSteps,
	repeatSuggestions,
	type TimelineWord,
} from "../suggestions";

const word = (
	text: string,
	start: number,
	end: number,
	elementId = "v1",
): TimelineWord => ({
	text,
	start,
	end,
	elementId,
});

describe("edit suggestion rules (T5.4)", () => {
	test("hesitations merge, real words stay", () => {
		const found = fillerSuggestions({
			words: [
				word("So", 0, 0.3),
				word(" um,", 0.4, 0.6),
				word("uh", 0.7, 0.9),
				word("like", 1, 1.2),
				word("음...", 2, 2.4),
				word("그", 2.5, 2.6),
			],
		});
		expect(found.map((item) => [item.start, item.end, item.reason])).toEqual([
			[0.4, 0.9, 'Hesitation: "um, uh"'],
			[2, 2.4, 'Hesitation: "음..."'],
		]);
	});

	test("immediate repeats of a word or phrase cut the first take", () => {
		const found = repeatSuggestions({
			words: [
				word("I", 0, 0.2),
				word("think", 0.3, 0.6),
				word("I", 0.7, 0.8),
				word("think", 0.9, 1.2),
				word("the", 1.3, 1.4),
				word("The", 1.5, 1.6),
				word("plan", 1.7, 2),
				word("plan", 4, 4.3),
				word("go", 5, 5.2, "v1"),
				word("go", 5.3, 5.5, "v2"),
			],
		});
		expect(found.map((item) => [item.start, item.end, item.reason])).toEqual([
			[0, 0.7, 'Repeated: "I think"'],
			[1.3, 1.5, 'Repeated: "the"'],
		]);
	});

	test("ranges merge, complement and become right-to-left cuts", () => {
		expect(
			mergeRanges({
				ranges: [
					{ start: 3, end: 4 },
					{ start: 0, end: 1 },
					{ start: 1.02, end: 2 },
				],
				gap: 0.05,
			}),
		).toEqual([
			{ start: 0, end: 2 },
			{ start: 3, end: 4 },
		]);
		expect(
			complementRanges({
				keep: [
					{ start: 1, end: 2 },
					{ start: 2.1, end: 3 },
					{ start: 5, end: 6 },
				],
				duration: 10,
			}),
		).toEqual([
			{ start: 0, end: 1 },
			{ start: 3, end: 5 },
			{ start: 6, end: 10 },
		]);
		expect(
			removalSteps({
				ranges: [
					{ start: 1, end: 2 },
					{ start: 5, end: 6 },
				],
			}).map((step) => step.input.start),
		).toEqual([5, 1]);
		expect(queryTerms("Settings, the a dark-mode")).toEqual([
			"settings",
			"the",
			"dark-mode",
		]);
	});
});

describe("edit suggestion jobs and plans (T5.4)", () => {
	const asset: MediaAsset = {
		id: "media-video",
		name: "talk.webm",
		type: "video",
		duration: 10,
		hasAudio: true,
		file: new File(["v"], "talk.webm"),
	};
	const transcript = {
		mediaId: "media-video",
		words: [
			{ text: "Hello", start: 0.5, end: 0.9 },
			{ text: "um", start: 1, end: 1.4 },
			{ text: "we", start: 2, end: 2.2 },
			{ text: "we", start: 2.3, end: 2.5 },
			{ text: "start", start: 2.6, end: 3 },
		],
	} as unknown as SourceTranscript;
	let restore: Array<{ mockRestore: () => void }> = [];
	afterEach(() => {
		for (const spy of restore) spy.mockRestore();
		restore = [];
	});
	const setup = ({ transcripts = true } = {}) => {
		const editor = setupEditor({
			main: [videoClip({ id: "v1", start: 0, duration: 10 })],
		});
		restore.push(spyOn(editor.media, "getAssets").mockReturnValue([asset]));
		restore.push(
			spyOn(transcription, "transcriptionJobs").mockReturnValue({
				getSnapshot: () =>
					transcripts ? [{ id: "t1", status: "complete" }] : [],
				transcript: () => transcript,
			} as unknown as transcription.TranscriptionJobs),
		);
		return editor;
	};
	const silence =
		(ranges: Array<{ start: number; end: number }>) => async () => ({
			projectId: "",
			sceneId: "",
			revision: 0,
			ranges,
		});

	test("collects silence, hesitations and repeats, then plans, applies and rolls back", async () => {
		const editor = setup();
		const jobs = new SuggestionJobs({
			editor,
			analyzeSilence: silence([{ start: 6, end: 8 }]),
		});
		const started = jobs.start({});
		expect(started).toMatchObject({
			status: "running",
			sources: { silence: true, transcripts: 1 },
		});
		const done = await jobs.wait({ jobId: started.id });
		expect(
			done.suggestions.map((item) => [
				item.id,
				item.kind,
				item.start,
				item.end,
			]),
		).toEqual([
			["s1", "filler", 1, 1.4],
			["s2", "repeat", 2, 2.3],
			["s3", "silence", 6, 8],
		]);

		const registry = createDefaultAgentToolRegistry();
		const revision = editor.command.getRevision();
		let created: {
			planId: string;
			preview: { durationAfter: number };
			steps: unknown[];
		} | null = null;
		jobs.plan({
			jobId: started.id,
			mode: "remove",
			suggestionIds: ["s3", "s1"],
			createPlan: (plan) => {
				const result = registry.execute({
					editor,
					call: { name: "create_edit_plan", input: plan },
				});
				created = (result as { output: typeof created }).output;
				return created;
			},
		});
		const plan = created as unknown as {
			planId: string;
			preview: { durationAfter: number };
			steps: Array<{ input: { start: number }; note: string }>;
		};
		// Planning previews only.
		expect(editor.command.getRevision()).toBe(revision);
		expect(plan.steps.map((step) => [step.input.start, step.note])).toEqual([
			[6, "Quiet for 2.00s"],
			[1, 'Hesitation: "um"'],
		]);
		expect(plan.preview.durationAfter).toBeCloseTo(7.6, 5);
		const applied = registry.execute({
			editor,
			call: { name: "apply_edit_plan", input: { planId: plan.planId } },
		});
		expect(applied.ok).toBe(true);
		expect(
			mediaTimeToSeconds({ time: editor.timeline.getTotalDuration() }),
		).toBeCloseTo(7.6, 2);
		// Edited since: old suggestions refuse to plan again.
		expect(() =>
			jobs.plan({ jobId: started.id, mode: "remove", createPlan: () => null }),
		).toThrow(expect.objectContaining({ code: "STALE_REVISION" }));
		expect(
			registry.execute({
				editor,
				call: { name: "rollback_edit_plan", input: { planId: plan.planId } },
			}).ok,
		).toBe(true);
		expect(
			mediaTimeToSeconds({ time: editor.timeline.getTotalDuration() }),
		).toBe(10);
	});

	test("keep mode cuts everything outside highlights from saved descriptions", async () => {
		const editor = setup({ transcripts: false });
		const registry = createDefaultAgentToolRegistry();
		const call = (name: string, input: unknown) =>
			registry.execute({ editor, call: { name, input } }) as {
				ok: boolean;
				output: Record<string, unknown>;
				error?: { code: string };
			};
		expect(
			call("save_visual_descriptions", {
				clipId: "v1",
				model: "m",
				segments: [
					{
						sourceStart: 1,
						sourceEnd: 3,
						text: "Opens the Settings menu",
						confidence: 0.9,
					},
					{
						sourceStart: 4,
						sourceEnd: 5,
						text: "Scrolls a list",
						confidence: 0.9,
					},
					{
						sourceStart: 7,
						sourceEnd: 9,
						text: "Turns on dark mode in settings",
						confidence: 0.6,
					},
				],
			}).ok,
		).toBe(true);
		const started = call("find_edit_suggestions", {
			silence: false,
			highlightQuery: "settings",
		});
		expect(started).toMatchObject({ ok: true, output: { status: "complete" } });
		const jobId = started.output.id as string;
		await suggestionJobs({ editor }).wait({ jobId });
		const read = call("get_edit_suggestions", { jobId });
		expect(
			(
				read.output.suggestions as Array<{
					kind: string;
					action: string;
					start: number;
				}>
			).map((item) => [item.kind, item.action, item.start]),
		).toEqual([
			["highlight", "keep", 1],
			["highlight", "keep", 7],
		]);
		const planned = call("plan_edit_suggestions", { jobId, mode: "keep" });
		expect(planned).toMatchObject({ ok: true, output: { status: "draft" } });
		expect(
			(
				planned.output.steps as Array<{ input: { start: number; end: number } }>
			).map((step) => [step.input.start, step.input.end]),
		).toEqual([
			[9, 10],
			[3, 7],
			[0, 1],
		]);
		expect(
			(planned.output.preview as { durationAfter: number }).durationAfter,
		).toBeCloseTo(4, 5);
		expect(tracksOf(editor).main.elements).toHaveLength(1);
		expect(
			call("plan_edit_suggestions", { jobId, mode: "remove" }).error?.code,
		).toBe("OUT_OF_RANGE");
		expect(
			call("plan_edit_suggestions", {
				jobId,
				mode: "remove",
				suggestionIds: ["s1"],
			}).error?.code,
		).toBe("INVALID_INPUT");
		expect(
			call("plan_edit_suggestions", { jobId, suggestionIds: ["s9"] }).error
				?.code,
		).toBe("NOT_FOUND");
	});

	test("nothing to analyse, one job at a time, cancel", async () => {
		const editor = setup({ transcripts: false });
		const empty = new SuggestionJobs({ editor, analyzeSilence: silence([]) });
		expect(() => empty.start({ silence: false })).toThrow(
			expect.objectContaining({ code: "INVALID_INPUT" }),
		);
		const hanging = new SuggestionJobs({
			editor,
			analyzeSilence: ({ signal }) =>
				new Promise((_, reject) =>
					signal.addEventListener("abort", () =>
						reject(new DOMException("x", "AbortError")),
					),
				),
		});
		const job = hanging.start({});
		expect(() => hanging.start({})).toThrow(
			expect.objectContaining({ code: "CONFLICT" }),
		);
		expect(() =>
			hanging.plan({ jobId: job.id, mode: "remove", createPlan: () => null }),
		).toThrow(expect.objectContaining({ code: "CONFLICT" }));
		hanging.cancel({ jobId: job.id });
		expect(await hanging.wait({ jobId: job.id })).toMatchObject({
			status: "cancelled",
		});
	});
});
