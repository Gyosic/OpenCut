import { AgentToolError } from "@/agent/errors";
import type { EditorCore } from "@/core";
import { transcriptionJobs } from "@/transcription/jobs";
import { mapSourceTranscript } from "@/transcription/source-mapping";
import type { SilenceAnalysis } from "@/transcription/silence";
import { mediaTimeToSeconds } from "@/wasm";
import {
	type EditSuggestion,
	type TimeRange,
	type TimelineWord,
	complementRanges,
	fillerSuggestions,
	highlightSuggestions,
	mergeRanges,
	removalSteps,
	repeatSuggestions,
} from "./suggestions";

export interface SuggestionJob {
	id: string;
	projectId: string;
	sceneId: string;
	revision: number;
	status: "running" | "complete" | "failed" | "cancelled";
	sources: { silence: boolean; transcripts: number; highlightQuery?: string };
	suggestions: EditSuggestion[];
	stale?: boolean;
	error?: { code: string; message: string };
}

export interface SuggestionOptions {
	silence?: boolean;
	thresholdDb?: number;
	minSilence?: number;
	padding?: number;
	/** Use completed transcripts for hesitations and repeats. */
	speech?: boolean;
	highlightQuery?: string;
}

type AnalyzeSilence = (args: {
	editor: EditorCore;
	signal: AbortSignal;
	thresholdDb: number;
	minSilence: number;
	padding: number;
}) => Promise<SilenceAnalysis>;

/** Lazy so this module does not import the agent registry at load time. */
const defaultAnalyzeSilence: AnalyzeSilence = async (args) =>
	(await import("@/transcription/silence")).analyzeTimelineSilence(args);

export type CreatePlan = (plan: {
	title: string;
	rationale: string;
	steps: ReturnType<typeof removalSteps>;
}) => unknown;

const MAX_PLAN_STEPS = 50;
const MAX_JOBS = 5;

type Entry = {
	job: SuggestionJob;
	controller: AbortController;
	promise: Promise<void>;
};

/** Collects edit suggestions in the background; plans are made on request. */
export class SuggestionJobs {
	private entries = new Map<string, Entry>();
	private listeners = new Set<() => void>();
	private snapshot: SuggestionJob[] = [];
	private nextId = 1;

	constructor(
		private readonly options: {
			editor: EditorCore;
			analyzeSilence?: AnalyzeSilence;
		},
	) {}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	getSnapshot = () => this.snapshot;

	private notify() {
		this.snapshot = [...this.entries.values()]
			.filter(({ job }) => this.inScope(job))
			.map(({ job }) => ({ ...job, stale: this.isStale(job) }));
		for (const listener of this.listeners) listener();
	}

	private inScope(job: SuggestionJob): boolean {
		const { editor } = this.options;
		return (
			editor.project.getActiveOrNull()?.metadata.id === job.projectId &&
			editor.scenes.getActiveSceneOrNull()?.id === job.sceneId
		);
	}

	private isStale(job: SuggestionJob): boolean {
		return this.options.editor.command.getRevision() !== job.revision;
	}

	/** Words of every completed transcript, placed on the current timeline. */
	private timelineWords(): { words: TimelineWord[]; transcripts: number } {
		const { editor } = this.options;
		const jobs = transcriptionJobs({ editor });
		const assets = editor.media.getAssets();
		const tracks = editor.scenes.getActiveScene().tracks;
		const seen = new Set<string>();
		const words: TimelineWord[] = [];
		let transcripts = 0;
		for (const job of [...jobs.getSnapshot()].reverse()) {
			if (job.status !== "complete") continue;
			let transcript: ReturnType<typeof jobs.transcript>;
			try {
				transcript = jobs.transcript({ jobId: job.id });
			} catch {
				continue;
			}
			if (seen.has(transcript.mediaId)) continue;
			const asset = assets.find((item) => item.id === transcript.mediaId);
			if (!asset) continue;
			seen.add(transcript.mediaId);
			transcripts++;
			for (const word of mapSourceTranscript({ tracks, asset, transcript }))
				words.push({
					text: word.text,
					start: word.start,
					end: word.end,
					elementId: word.elementId,
				});
		}
		words.sort((a, b) => a.start - b.start);
		return { words, transcripts };
	}

	start(options: SuggestionOptions): SuggestionJob {
		const { editor } = this.options;
		const project = editor.project.getActive();
		if (!project)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "No project is open",
			});
		if ([...this.entries.values()].some(({ job }) => job.status === "running"))
			throw new AgentToolError({
				code: "CONFLICT",
				message: "Edit suggestions are already being collected",
			});
		const silence = options.silence ?? true;
		const speech = options.speech ?? true;
		const query = options.highlightQuery?.trim() || undefined;
		const { words, transcripts } = speech
			? this.timelineWords()
			: { words: [], transcripts: 0 };
		if (!silence && words.length === 0 && !query)
			throw new AgentToolError({
				code: "INVALID_INPUT",
				message:
					"Nothing to analyse: enable silence, transcribe speech first (transcribe_media), or give a highlightQuery",
			});
		const found = [
			...fillerSuggestions({ words }),
			...repeatSuggestions({ words }),
			...(query
				? highlightSuggestions({
						tracks: editor.scenes.getActiveScene().tracks,
						analyses: project.analyses ?? [],
						query,
					})
				: []),
		];
		const job: SuggestionJob = {
			id: `suggest-${this.nextId++}`,
			projectId: project.metadata.id,
			sceneId: editor.scenes.getActiveScene().id,
			revision: editor.command.getRevision(),
			status: "running",
			sources: {
				silence,
				transcripts,
				...(query ? { highlightQuery: query } : {}),
			},
			suggestions: [],
		};
		const controller = new AbortController();
		const finish = (silenceRanges: TimeRange[]) => {
			const all = [
				...silenceRanges.map((range) => ({
					kind: "silence" as const,
					action: "remove" as const,
					start: range.start,
					end: range.end,
					reason: `Quiet for ${(range.end - range.start).toFixed(2)}s`,
					score: Math.min(1, 0.5 + (range.end - range.start) / 4),
				})),
				...found,
			].sort((a, b) => a.start - b.start || a.end - b.end);
			job.suggestions = all.map((item, index) => ({
				id: `s${index + 1}`,
				...item,
			}));
			job.status = "complete";
		};
		const run = async () => {
			try {
				let ranges: TimeRange[] = [];
				if (silence) {
					const analysis = await (
						this.options.analyzeSilence ?? defaultAnalyzeSilence
					)({
						editor,
						signal: controller.signal,
						thresholdDb: options.thresholdDb ?? -40,
						minSilence: options.minSilence ?? 0.5,
						padding: options.padding ?? 0.15,
					});
					ranges = analysis.ranges;
				}
				if (controller.signal.aborted) {
					job.status = "cancelled";
					return;
				}
				if (this.isStale(job) || !this.inScope(job))
					throw new AgentToolError({
						code: "STALE_REVISION",
						message:
							"The timeline changed while collecting suggestions; run it again",
					});
				finish(ranges);
			} catch (error) {
				if (controller.signal.aborted) job.status = "cancelled";
				else {
					job.status = "failed";
					job.error =
						error instanceof AgentToolError
							? { code: error.code, message: error.message }
							: {
									code: "INTERNAL",
									message:
										error instanceof Error ? error.message : String(error),
								};
				}
			} finally {
				this.notify();
			}
		};
		const entry: Entry = { job, controller, promise: Promise.resolve() };
		this.entries.set(job.id, entry);
		for (const old of [...this.entries.keys()].slice(0, -MAX_JOBS))
			this.entries.delete(old);
		entry.promise = run();
		this.notify();
		return this.get({ jobId: job.id });
	}

	get({ jobId }: { jobId: string }): SuggestionJob {
		const entry = this.entries.get(jobId);
		if (!entry || !this.inScope(entry.job))
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Edit suggestions not found in this project and scene",
			});
		return {
			...entry.job,
			suggestions: entry.job.suggestions.map((item) => ({ ...item })),
			stale: this.isStale(entry.job),
		};
	}

	async wait({ jobId }: { jobId: string }): Promise<SuggestionJob> {
		this.get({ jobId });
		await this.entries.get(jobId)?.promise;
		return this.get({ jobId });
	}

	cancel({ jobId }: { jobId: string }) {
		this.get({ jobId });
		this.entries.get(jobId)?.controller.abort();
	}

	cancelAll() {
		for (const entry of this.entries.values())
			if (entry.job.status === "running") entry.controller.abort();
	}

	/**
	 * Turn chosen suggestions into an edit plan (preview only):
	 * remove = cut the chosen remove spans; keep = cut everything outside the
	 * chosen highlights. Refused when the timeline changed since analysis.
	 */
	plan({
		jobId,
		suggestionIds,
		mode,
		title,
		createPlan,
	}: {
		jobId: string;
		suggestionIds?: string[];
		mode: "remove" | "keep";
		title?: string;
		createPlan: CreatePlan;
	}) {
		const job = this.get({ jobId });
		if (job.status !== "complete")
			throw new AgentToolError({
				code: "CONFLICT",
				message: `The suggestions are ${job.status}, not complete`,
			});
		if (job.stale)
			throw new AgentToolError({
				code: "STALE_REVISION",
				message:
					"The timeline changed since these suggestions; collect them again",
			});
		const action = mode === "keep" ? "keep" : "remove";
		let chosen: EditSuggestion[];
		if (suggestionIds) {
			chosen = [...new Set(suggestionIds)].map((id) => {
				const found = job.suggestions.find((item) => item.id === id);
				if (!found)
					throw new AgentToolError({
						code: "NOT_FOUND",
						message: `Suggestion ${id} not found`,
					});
				if (found.action !== action)
					throw new AgentToolError({
						code: "INVALID_INPUT",
						message: `Suggestion ${id} is a ${found.action} suggestion; mode "${mode}" uses ${action} suggestions`,
					});
				return found;
			});
		} else chosen = job.suggestions.filter((item) => item.action === action);
		if (chosen.length === 0)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: `There are no ${action} suggestions to plan`,
			});
		const duration = mediaTimeToSeconds({
			time: this.options.editor.timeline.getTotalDuration(),
		});
		const ranges =
			mode === "keep"
				? complementRanges({ keep: chosen, duration })
				: mergeRanges({ ranges: chosen, gap: 0.05 });
		if (ranges.length === 0)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "The highlights already cover the whole timeline",
			});
		if (ranges.length > MAX_PLAN_STEPS)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: `That is ${ranges.length} cuts; a plan holds at most ${MAX_PLAN_STEPS}. Choose fewer suggestions`,
			});
		const reasons = (range: TimeRange) =>
			chosen
				.filter((item) =>
					mode === "keep"
						? false
						: item.start < range.end && item.end > range.start,
				)
				.map((item) => item.reason)
				.slice(0, 3)
				.join("; ") || `${range.start.toFixed(2)}–${range.end.toFixed(2)}s`;
		const kept =
			mode === "keep"
				? chosen.reduce((sum, item) => sum + item.end - item.start, 0)
				: 0;
		return createPlan({
			title:
				title ??
				(mode === "keep"
					? `Keep ${chosen.length} highlights`
					: `Remove ${chosen.length} suggested spans`),
			rationale:
				mode === "keep"
					? `Keeps about ${kept.toFixed(1)}s around: ${chosen
							.slice(0, 5)
							.map((item) => item.reason)
							.join("; ")}`
					: `Cuts ${ranges.length} spans (${chosen
							.map((item) => item.kind)
							.filter((kind, index, all) => all.indexOf(kind) === index)
							.join(", ")}) found locally. Review before applying.`,
			steps: removalSteps({ ranges, notes: reasons }),
		});
	}
}

const managers = new WeakMap<EditorCore, SuggestionJobs>();
export function suggestionJobs({
	editor,
}: {
	editor: EditorCore;
}): SuggestionJobs {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new SuggestionJobs({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
