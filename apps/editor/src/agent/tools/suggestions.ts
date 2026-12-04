import { z } from "zod";
import { suggestionJobs } from "@/editing/suggestion-jobs";
import { AgentToolError } from "../errors";
import type { AgentToolRegistry } from "../registry";
import { defineJobTool, defineReadTool } from "../types";

const jobInput = z.object({ jobId: z.string().min(1) }).strict();

export const findEditSuggestionsTool = defineJobTool({
	name: "find_edit_suggestions",
	description:
		"Collect reviewable edit suggestions for the whole timeline on this device: silent spans (mixed-audio level, not voice detection), hesitation words (um/uh/음/어) and immediately repeated words from completed transcripts (run transcribe_media first), and highlights = spans whose saved visual descriptions (save_visual_descriptions) mention highlightQuery. Returns a job id; poll get_edit_suggestions. Nothing is edited. Each suggestion has kind, action remove|keep, timeline start/end, reason and score.",
	input: z
		.object({
			silence: z.boolean().default(true),
			thresholdDb: z.number().min(-96).max(-1).default(-40),
			minSilence: z.number().min(0.02).max(60).default(0.5),
			padding: z.number().min(0).max(10).default(0.15),
			speech: z
				.boolean()
				.default(true)
				.describe("Use completed transcripts for hesitations and repeats"),
			highlightQuery: z
				.string()
				.max(200)
				.optional()
				.describe(
					"Words describing what to keep, matched against saved visual descriptions",
				),
		})
		.strict(),
	run: ({ editor, input }) => suggestionJobs({ editor }).start(input),
});

export const getEditSuggestionsTool = defineReadTool({
	name: "get_edit_suggestions",
	description:
		"Read edit suggestion status and suggestions; omit jobId to list recent ones. stale=true means the timeline changed since: collect again before planning.",
	input: z.object({ jobId: z.string().min(1).optional() }).strict(),
	run: ({ editor, input }) => {
		const jobs = suggestionJobs({ editor });
		return input.jobId
			? jobs.get({ jobId: input.jobId })
			: { jobs: jobs.getSnapshot().map((job) => jobs.get({ jobId: job.id })) };
	},
});

export const cancelEditSuggestionsTool = defineJobTool({
	name: "cancel_edit_suggestions",
	description: "Stop collecting edit suggestions. Nothing is edited.",
	input: jobInput,
	run: ({ editor, input }) => {
		const jobs = suggestionJobs({ editor });
		jobs.cancel(input);
		return jobs.get(input);
	},
});

/** Needs the registry to create the plan, so it is registered with the plan tools. */
export function createSuggestionPlanTool({
	registry,
}: {
	registry: AgentToolRegistry;
}) {
	return defineReadTool({
		name: "plan_edit_suggestions",
		description:
			'Turn chosen edit suggestions into an edit plan (dry-run preview, nothing applied): mode "remove" cuts the chosen remove suggestions (default all of them); mode "keep" cuts everything outside the chosen highlights (a condensed cut). Cuts close gaps on all tracks so sync is kept. Show the preview, then apply_edit_plan only after the user agrees; rollback_edit_plan undoes it. Max 50 cuts.',
		input: z
			.object({
				jobId: z.string().min(1),
				mode: z.enum(["remove", "keep"]).default("remove"),
				suggestionIds: z.array(z.string().min(1)).min(1).max(500).optional(),
				title: z.string().min(1).max(120).optional(),
			})
			.strict(),
		run: ({ editor, input }) =>
			suggestionJobs({ editor }).plan({
				...input,
				createPlan: (plan) => {
					const result = registry.execute({
						editor,
						call: { name: "create_edit_plan", input: plan },
					});
					if (!result.ok) throw new AgentToolError(result.error);
					return result.output;
				},
			}),
	});
}
