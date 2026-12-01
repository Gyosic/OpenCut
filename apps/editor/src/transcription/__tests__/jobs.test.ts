import { expect, spyOn, test } from "bun:test";
import { setupEditor, videoClip, tracksOf } from "@/agent/__tests__/fixtures";
import { createDefaultAgentToolRegistry } from "@/agent";
import type { MediaAsset } from "@/media/types";
import * as source from "../source";
import { TranscriptionJobs, transcriptionJobs } from "../jobs";

const asset: MediaAsset = {
	id: "media-video",
	type: "video",
	name: "source.webm",
	hasAudio: true,
	file: new File(["audio"], "source.webm"),
};
const transcript: source.SourceTranscript = {
	id: "test",
	version: 1,
	projectId: "project-test",
	mediaId: asset.id,
	mediaHash: "a".repeat(64),
	modelId: "whisper-tiny",
	model: "test-model",
	modelVersion: source.SOURCE_TRANSCRIPT_VERSION,
	language: "ko",
	duration: 3,
	text: "안녕 화면",
	words: [
		{ text: "안녕", start: 0.2, end: 0.5 },
		{ text: " 화면", start: 1.5, end: 1.8 },
	],
	createdAt: new Date().toISOString(),
};
const options = {
	mediaId: asset.id,
	language: "ko" as const,
	modelId: "whisper-tiny" as const,
};
const output = { transcript, cached: true };

test("AI caption job returns immediately, completes as one undo step, and exposes paginated source/timeline words", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "clip", start: 0, duration: 3 })],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const inference = spyOn(source, "transcribeSource").mockResolvedValue(output);
	const jobs = transcriptionJobs({ editor });
	try {
		const registry = createDefaultAgentToolRegistry();
		const before = editor.command.getRevision();
		const started = registry.execute({
			editor,
			call: { name: "generate_subtitles", input: options },
			expectedRevision: before,
		});
		expect(started).toMatchObject({
			ok: true,
			changed: false,
			revision: before,
			output: { status: "running" },
		});
		const job = jobs.getSnapshot()[0];
		await jobs.wait({ jobId: job.id });
		expect(jobs.get({ jobId: job.id })).toMatchObject({
			status: "complete",
			cached: true,
			wordCount: 2,
		});
		expect(editor.command.getRevision()).toBe(before + 1);
		expect(tracksOf(editor).overlay).toHaveLength(1);
		expect(
			registry.execute({
				editor,
				call: {
					name: "get_transcript",
					input: { jobId: job.id, offset: 1, limit: 1 },
				},
			}),
		).toMatchObject({
			ok: true,
			changed: false,
			output: {
				totalWords: 2,
				words: [transcript.words[1]],
				mappings: [{ elementId: "clip", wordIndex: 1, start: 1.5, end: 1.8 }],
			},
		});
		expect(
			registry.execute({
				editor,
				call: { name: "get_transcription_job", input: { jobId: job.id } },
			}),
		).toMatchObject({ ok: true, output: { status: "complete" } });
		editor.command.undo();
		expect(tracksOf(editor).overlay).toHaveLength(0);
		editor.command.redo();
		expect(tracksOf(editor).overlay).toHaveLength(1);
	} finally {
		jobs.dispose();
		inference.mockRestore();
		media.mockRestore();
	}
});

test("manual editing during caption recognition fails stale without adding captions; transcript-only jobs allow edits", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "clip", start: 0, duration: 3 })],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const held = Promise.withResolvers<typeof output>();
	const jobs = new TranscriptionJobs({
		editor,
		transcribe: () => held.promise,
	});
	try {
		const job = jobs.start({ ...options, mode: "captions" });
		editor.timeline.updateElements({
			updates: [
				{ trackId: "main", elementId: "clip", patch: { name: "manual edit" } },
			],
		});
		held.resolve(output);
		await expect(jobs.wait({ jobId: job.id })).rejects.toMatchObject({
			code: "STALE_REVISION",
		});
		expect(jobs.get({ jobId: job.id })).toMatchObject({
			status: "failed",
			error: { code: "STALE_REVISION" },
		});
		expect(tracksOf(editor).overlay).toHaveLength(0);
		expect(tracksOf(editor).main.elements[0].name).toBe("manual edit");
		const read = jobs.start(options);
		await jobs.wait({ jobId: read.id });
		expect(jobs.get({ jobId: read.id }).status).toBe("complete");
	} finally {
		jobs.dispose();
		media.mockRestore();
	}
});

test("job tools reject missing/invalid input and concurrency, cancellation prevents editing and permits retry", async () => {
	const editor = setupEditor({
		main: [videoClip({ id: "clip", start: 0, duration: 3 })],
	});
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const held = Promise.withResolvers<typeof output>();
	const inference = spyOn(source, "transcribeSource").mockImplementation(
		() => held.promise,
	);
	const jobs = transcriptionJobs({ editor });
	const registry = createDefaultAgentToolRegistry();
	const run = (name: string, input: unknown) =>
		registry.execute({ editor, call: { name, input } });
	try {
		const before = editor.command.getRevision();
		expect(
			run("transcribe_media", { ...options, mediaId: "missing" }),
		).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
		expect(
			run("transcribe_media", { ...options, language: "invalid" }),
		).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
		expect(run("get_transcription_job", { jobId: "missing" })).toMatchObject({
			ok: false,
			error: { code: "NOT_FOUND" },
		});
		expect(run("cancel_transcription_job", { jobId: "missing" })).toMatchObject(
			{ ok: false, error: { code: "NOT_FOUND" } },
		);
		expect(run("generate_subtitles", options)).toMatchObject({ ok: true });
		const job = jobs.getSnapshot()[0];
		expect(run("get_transcript", { jobId: job.id })).toMatchObject({
			ok: false,
			error: { code: "CONFLICT" },
		});
		expect(run("transcribe_media", options)).toMatchObject({
			ok: false,
			error: { code: "CONFLICT" },
		});
		expect(run("cancel_transcription_job", { jobId: job.id })).toMatchObject({
			ok: true,
			changed: false,
		});
		held.resolve(output);
		await expect(jobs.wait({ jobId: job.id })).rejects.toMatchObject({
			code: "CANCELLED",
		});
		expect(editor.command.getRevision()).toBe(before);
		expect(tracksOf(editor).overlay).toHaveLength(0);
		expect(run("transcribe_media", options)).toMatchObject({ ok: true });
		await jobs.wait({ jobId: jobs.getSnapshot()[1].id });
		expect(editor.command.getRevision()).toBe(before);
	} finally {
		jobs.dispose();
		inference.mockRestore();
		media.mockRestore();
	}
});

test("scope change cancels jobs and hides prior project records; timeout is cancellable", async () => {
	const editor = setupEditor();
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const jobs = new TranscriptionJobs({
		editor,
		timeoutMs: 15,
		transcribe: ({ signal }) =>
			new Promise((_, reject) => {
				signal.addEventListener(
					"abort",
					() => reject(new DOMException("cancelled", "AbortError")),
					{ once: true },
				);
			}),
	});
	try {
		const job = jobs.start(options);
		await expect(jobs.wait({ jobId: job.id })).rejects.toMatchObject({
			code: "CANCELLED",
		});
		const old = editor.project.getActive();
		editor.project.setActiveProject({
			project: {
				...old,
				metadata: { ...old.metadata, id: "different-project" },
			},
		});
		expect(jobs.getSnapshot()).toHaveLength(0);
		expect(() => jobs.get({ jobId: job.id })).toThrow("not found");
	} finally {
		jobs.dispose();
		media.mockRestore();
	}
});

test("leaving a project cancels pending inference; empty mappings fail without a history entry", async () => {
	const editor = setupEditor();
	const media = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
	const held = Promise.withResolvers<typeof output>();
	const jobs = new TranscriptionJobs({
		editor,
		transcribe: () => held.promise,
	});
	try {
		const job = jobs.start({ ...options, mode: "captions" });
		const finished = jobs.wait({ jobId: job.id });
		const old = editor.project.getActive();
		editor.project.setActiveProject({
			project: { ...old, metadata: { ...old.metadata, id: "another-project" } },
		});
		held.resolve(output);
		await expect(finished).rejects.toMatchObject({ code: "CANCELLED" });
		expect(jobs.getSnapshot()).toHaveLength(0);
		editor.project.setActiveProject({ project: old });
		const before = editor.command.getRevision();
		const empty = jobs.start({ ...options, mode: "captions" });
		await expect(jobs.wait({ jobId: empty.id })).rejects.toMatchObject({
			code: "OUT_OF_RANGE",
		});
		expect(editor.command.getRevision()).toBe(before);
		expect(tracksOf(editor).overlay).toHaveLength(0);
	} finally {
		jobs.dispose();
		media.mockRestore();
	}
});
