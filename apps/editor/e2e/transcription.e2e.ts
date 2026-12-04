import { expect, type Page, test } from "@playwright/test";
import {
	bridgeTool,
	fixture,
	getTracks,
	openNewProject,
	projectIdFromUrl,
	waitForBridge,
} from "./helpers";

async function mockRecognition({
	page,
	hold = false,
}: {
	page: Page;
	hold?: boolean;
}) {
	await page.addInitScript(
		({ hold }) => {
			const NativeWorker = window.Worker;
			const state = {
				terminated: 0,
				recognitions: 0,
				models: [] as string[],
				hold,
				release: () => {},
			};
			Object.assign(window, { __stt: state });
			class RecognitionWorker extends EventTarget {
				stopped = false;
				postMessage(message: { type: string; modelId?: string }) {
					if (message.type === "init") {
						state.models.push(message.modelId ?? "");
						setTimeout(() => this.emit({ type: "init-complete" }), 10);
					} else if (message.type === "transcribe") {
						state.recognitions++;
						state.release = () =>
							this.emit({
								type: "transcribe-complete",
								text: "안녕하세요 화면을 엽니다",
								segments: [],
								words: [
									{ text: "안녕하세요", start: 0.2, end: 0.5 },
									{ text: " 화면을", start: 1.5, end: 1.8 },
									{ text: " 엽니다", start: 1.9, end: 2.3 },
								],
							});
						if (!state.hold) setTimeout(state.release, 20);
					}
				}
				emit(data: unknown) {
					if (!this.stopped)
						this.dispatchEvent(new MessageEvent("message", { data }));
				}
				terminate() {
					this.stopped = true;
					state.terminated++;
				}
			}
			window.Worker = function MockWorker(
				url: string | URL,
				options?: WorkerOptions,
			) {
				return options?.name === "opencut-transcription"
					? new RecognitionWorker()
					: new NativeWorker(url, options);
			} as unknown as typeof Worker;
		},
		{ hold },
	);
}

async function prepare({
	page,
	request,
}: Parameters<typeof openNewProject>[0]) {
	await openNewProject({ page, request });
	await page.getByRole("button", { name: "Media", exact: true }).click();
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("tone-3s.wav"));
	const tile = page
		.locator("div.group", { has: page.locator('span[title="tone-3s.wav"]') })
		.first();
	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () =>
				(await getTracks({ request }))
					.filter((track) => track.role === "audio")
					.flatMap((track) => track.clips).length,
		)
		.toBe(1);
	await page.getByRole("button", { name: "Captions", exact: true }).click();
}

test("speech captions use word timing, preserve pauses and undo in one step", async ({
	page,
	request,
}) => {
	await mockRecognition({ page });
	await prepare({ page, request });
	const hint = page.getByTestId("stt-model-hint");
	await expect(hint).toContainText("Default.");
	await page
		.getByRole("combobox", { name: "Speech recognition model" })
		.selectOption("whisper-tiny");
	// Korean measurements per model (T6.9).
	await expect(hint).toContainText("inaccurate for Korean");
	await page
		.getByRole("button", { name: "Generate speech captions", exact: true })
		.click();
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	const captions = (await getTracks({ request }))
		.filter((track) => track.type === "text")
		.flatMap((track) => track.clips);
	expect(captions[0].start).toBeCloseTo(0.2);
	expect(captions[0].duration).toBeCloseTo(0.8);
	expect(captions[1].start).toBeCloseTo(1.5);
	expect(captions[1].end).toBeLessThanOrEqual(3);
	expect(
		await page.evaluate(
			() => (window as unknown as { __stt: { models: string[] } }).__stt.models,
		),
	).toEqual(["onnx-community/whisper-tiny_timestamped"]);
	await page.locator("body").click({ position: { x: 5, y: 5 } });
	await page.keyboard.press("Control+z");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(0);
	await page.keyboard.press("Control+Shift+z");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	await page.screenshot({ path: test.info().outputPath("word-captions.png") });
});

test("cancel and edits during recognition cannot apply outdated captions", async ({
	page,
	request,
}) => {
	await mockRecognition({ page, hold: true });
	await prepare({ page, request });
	await page
		.getByRole("button", { name: "Generate speech captions", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Cancel caption generation", exact: true })
		.click();
	await expect(
		page.getByRole("button", { name: "Generate speech captions", exact: true }),
	).toBeEnabled();
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(0);
	await page
		.getByRole("button", { name: "Generate speech captions", exact: true })
		.click();
	await expect(
		page.getByRole("button", {
			name: "Recognizing word timings…",
			exact: true,
		}),
	).toBeVisible();
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "수동 편집", start: 0, duration: 1 },
	});
	await page.evaluate(() =>
		(window as unknown as { __stt: { release: () => void } }).__stt.release(),
	);
	await expect(
		page.getByText(
			"The project or timeline changed during analysis. Generate again using the current edit.",
		),
	).toBeVisible();
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
});

test("source transcripts persist across reload and map cached words to retimed clips", async ({
	page,
	request,
}) => {
	await mockRecognition({ page });
	await prepare({ page, request });
	const projectId = projectIdFromUrl({ page });
	await page
		.getByRole("combobox", { name: "Speech recognition model" })
		.selectOption("whisper-tiny");
	await page.getByText("Source transcript and cache", { exact: true }).click();
	await page
		.getByLabel("Original media to analyze")
		.selectOption({ label: "tone-3s.wav" });
	await page
		.getByRole("button", { name: "Analyze or load transcript", exact: true })
		.click();
	await expect(
		page.getByText("Saved transcript on this device: 3 words", { exact: true }),
	).toBeVisible();
	const clip = (await getTracks({ request })).find(
		(track) => track.role === "audio",
	)?.clips[0];
	if (!clip) throw new Error("Audio clip missing");
	expect(
		(
			await bridgeTool({
				request,
				name: "set_clip_speed",
				input: { clipId: clip.id, rate: 2 },
			})
		).ok,
	).toBe(true);
	await page
		.getByRole("button", {
			name: "Generate captions from source transcript",
			exact: true,
		})
		.click();
	const captions = (await getTracks({ request }))
		.filter((track) => track.type === "text")
		.flatMap((track) => track.clips);
	expect(captions.map((clip) => [clip.start, clip.end])).toEqual([[0.1, 1.15]]);
	await bridgeTool({ request, name: "undo" });
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(0);
	await page.waitForTimeout(1200);
	await page.reload();
	await waitForBridge({ request, projectId });
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	await page
		.getByRole("combobox", { name: "Speech recognition model" })
		.selectOption("whisper-tiny");
	await page.getByText("Source transcript and cache", { exact: true }).click();
	await page
		.getByLabel("Original media to analyze")
		.selectOption({ label: "tone-3s.wav" });
	await page
		.getByRole("button", { name: "Analyze or load transcript", exact: true })
		.click();
	await expect(
		page.getByText("Loaded saved transcript: 3 words", { exact: true }),
	).toBeVisible();
	expect(
		await page.evaluate(
			() => (window as unknown as { __stt: { models: string[] } }).__stt.models,
		),
	).toEqual([]);
	await page
		.getByRole("button", { name: "Analyze again", exact: true })
		.click();
	await expect(
		page.getByText("Saved transcript on this device: 3 words", { exact: true }),
	).toBeVisible();
	expect(
		await page.evaluate(
			() => (window as unknown as { __stt: { models: string[] } }).__stt.models,
		),
	).toEqual(["onnx-community/whisper-tiny_timestamped"]);
	await page.screenshot({
		path: test.info().outputPath("source-transcript.png"),
	});
});

test("cancelling source recognition saves no transcript or captions and permits retry", async ({
	page,
	request,
}) => {
	await mockRecognition({ page, hold: true });
	await prepare({ page, request });
	await page.getByText("Source transcript and cache", { exact: true }).click();
	await page
		.getByLabel("Original media to analyze")
		.selectOption({ label: "tone-3s.wav" });
	await page
		.getByRole("button", { name: "Analyze or load transcript", exact: true })
		.click();
	await expect(
		page.getByRole("status").filter({ hasText: "Recognizing word timings…" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Generate speech captions", exact: true }),
	).toBeDisabled();
	await page
		.getByRole("button", { name: "Cancel caption generation", exact: true })
		.click();
	await expect(
		page.getByRole("button", {
			name: "Analyze or load transcript",
			exact: true,
		}),
	).toBeEnabled();
	await expect(
		page.getByText("Saved transcript on this device: 3 words", { exact: true }),
	).toHaveCount(0);
	await page.evaluate(() => {
		(window as unknown as { __stt: { hold: boolean } }).__stt.hold = false;
	});
	await page
		.getByRole("button", { name: "Analyze or load transcript", exact: true })
		.click();
	await expect(
		page.getByText("Saved transcript on this device: 3 words", { exact: true }),
	).toBeVisible();
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(0);
});

test("MCP background captions expose paginated transcripts and complete as one undo step", async ({
	page,
	request,
}) => {
	await mockRecognition({ page, hold: true });
	await prepare({ page, request });
	const assets = await bridgeTool<{ assets: Array<{ id: string }> }>({
		request,
		name: "get_media_assets",
	});
	const started = await bridgeTool<{ id: string; status: string }>({
		request,
		name: "generate_subtitles",
		input: {
			mediaId: assets.output.assets[0].id,
			modelId: "whisper-tiny",
			language: "ko",
		},
	});
	expect(started.ok).toBe(true);
	expect(started.output.status).toBe("running");
	await expect(
		page
			.getByRole("region", { name: "Speech analysis jobs" })
			.getByText("Running", { exact: true }),
	).toBeVisible();
	await expect
		.poll(async () =>
			page.evaluate(
				() =>
					(window as unknown as { __stt: { recognitions: number } }).__stt
						.recognitions,
			),
		)
		.toBe(1);
	await page.evaluate(() =>
		(window as unknown as { __stt: { release: () => void } }).__stt.release(),
	);
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<{ status: string }>({
						request,
						name: "get_transcription_job",
						input: { jobId: started.output.id },
					})
				).output.status,
		)
		.toBe("complete");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
	const transcript = await bridgeTool<{
		totalWords: number;
		words: Array<{ text: string }>;
	}>({
		request,
		name: "get_transcript",
		input: { jobId: started.output.id, offset: 1, limit: 1 },
	});
	expect(transcript.output.totalWords).toBe(3);
	expect(transcript.output.words).toEqual([
		{ text: " 화면을", start: 1.5, end: 1.8 },
	]);
	await bridgeTool({ request, name: "undo" });
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(0);
	await bridgeTool({ request, name: "redo" });
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(2);
});

test("MCP caption jobs reject stale edits and cancel without adding captions", async ({
	page,
	request,
}) => {
	await mockRecognition({ page, hold: true });
	await prepare({ page, request });
	const assets = await bridgeTool<{ assets: Array<{ id: string }> }>({
		request,
		name: "get_media_assets",
	});
	const input = {
		mediaId: assets.output.assets[0].id,
		modelId: "whisper-tiny",
		language: "ko",
	};
	const first = await bridgeTool<{ id: string }>({
		request,
		name: "generate_subtitles",
		input,
	});
	await expect
		.poll(async () =>
			page.evaluate(
				() =>
					(window as unknown as { __stt: { recognitions: number } }).__stt
						.recognitions,
			),
		)
		.toBe(1);
	await bridgeTool({
		request,
		name: "add_text",
		input: { text: "유지할 편집", start: 0, duration: 1 },
	});
	await page.evaluate(() =>
		(window as unknown as { __stt: { release: () => void } }).__stt.release(),
	);
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<{ error?: { code: string } }>({
						request,
						name: "get_transcription_job",
						input: { jobId: first.output.id },
					})
				).output.error?.code,
		)
		.toBe("STALE_REVISION");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
	const retry = await bridgeTool<{ id: string }>({
		request,
		name: "generate_subtitles",
		input: { ...input, force: true },
	});
	expect(
		(
			await bridgeTool({
				request,
				name: "cancel_transcription_job",
				input: { jobId: retry.output.id },
			})
		).ok,
	).toBe(true);
	await expect
		.poll(
			async () =>
				(
					await bridgeTool<{ status: string }>({
						request,
						name: "get_transcription_job",
						input: { jobId: retry.output.id },
					})
				).output.status,
		)
		.toBe("cancelled");
	await expect(page.locator('[data-element-type="text"]')).toHaveCount(1);
});

test("transcript word deletion previews, keeps tracks synchronized and restores from the review card", async ({
	page,
	request,
}) => {
	await mockRecognition({ page });
	await prepare({ page, request });
	await page.getByRole("button", { name: "Media", exact: true }).click();
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(fixture("test-4s.webm"));
	const tile = page
		.locator("div.group", { has: page.locator('span[title="test-4s.webm"]') })
		.first();
	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () =>
				(await getTracks({ request })).find((track) => track.role === "main")
					?.clips.length,
		)
		.toBe(1);
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	await page.getByText("Source transcript and cache", { exact: true }).click();
	await page
		.getByLabel("Original media to analyze")
		.selectOption({ label: "tone-3s.wav" });
	await page
		.getByRole("button", { name: "Analyze or load transcript", exact: true })
		.click();
	await expect(
		page.getByText("Saved transcript on this device: 3 words", { exact: true }),
	).toBeVisible();
	const audio = (await getTracks({ request })).find(
		(track) => track.role === "audio",
	)?.clips[0];
	if (!audio) throw new Error("Audio clip missing");
	const editing = page.getByRole("region", { name: "Transcript editing" });
	await editing.getByLabel("Clip to edit").selectOption(audio.id);
	await editing.getByRole("checkbox", { name: /안녕하세요/ }).check();
	const before = await getTracks({ request });
	await editing
		.getByRole("button", {
			name: "Preview selected range deletion",
			exact: true,
		})
		.click();
	expect(await getTracks({ request })).toEqual(before);
	await editing.getByRole("button", { name: "Apply", exact: true }).click();
	const after = await getTracks({ request });
	expect(
		after
			.find((track) => track.role === "main")
			?.clips.map((clip) => [clip.start, clip.end]),
	).toEqual([
		[0, 0.2],
		[0.2, 3.7],
	]);
	expect(
		after
			.find((track) => track.role === "audio")
			?.clips.map((clip) => [clip.start, clip.end]),
	).toEqual([
		[0, 0.2],
		[0.2, 2.7],
	]);
	await editing.getByRole("button", { name: "Roll back", exact: true }).click();
	expect(await getTracks({ request })).toEqual(before);
	await expect(
		editing.getByRole("checkbox", { name: /안녕하세요/ }),
	).toBeChecked();
});
