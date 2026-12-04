import { z } from "zod";
import { DEFAULT_BACKGROUND_BLUR_INTENSITY } from "@/background/blur";
import { UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";
import { UpdateElementsCommand } from "@/commands/timeline";
import { complementRanges } from "@/editing/suggestions";
import { SHORT_CANVAS, reframePatches } from "@/shorts/reframe";
import { shortJobs } from "@/shorts/short-jobs";
import { mediaTimeToSeconds } from "@/wasm";
import { AgentToolError } from "../errors";
import { requireProject, requireTracks } from "../state";
import { defineEditTool, defineJobTool, defineReadTool } from "../types";
import { removeTimeRangeTool } from "./edit";

const MAX_KEEP_RANGES = 50;

export const shortInput = z
	.object({
		keepRanges: z
			.array(
				z
					.object({
						start: z.number().finite().min(0),
						end: z.number().finite().positive(),
					})
					.refine(
						(range) => range.end > range.start,
						"end must be after start",
					),
			)
			.min(1)
			.max(MAX_KEEP_RANGES)
			.optional()
			.describe(
				"Timeline seconds to keep (e.g. highlight suggestions); everything else is cut on all tracks. Omit to keep the whole timeline",
			),
		fit: z
			.enum(["contain", "cover"])
			.default("contain")
			.describe(
				"contain = whole picture over a blurred copy (safe for screen recordings); cover = fill the frame, cropping the sides",
			),
		background: z
			.enum(["blur", "keep"])
			.default("blur")
			.describe("blur = blurred video behind letterboxed media"),
	})
	.strict();

export const makeShortFormatTool = defineEditTool({
	name: "make_short_format",
	description:
		"Turn the CURRENT project into a vertical 1080×1920 short in ONE undo step: optional keepRanges cut everything else (all tracks, sync kept), visual clips are reframed (fit contain or cover), text and graphics keep their relative place and width, background blur fills letterboxing. Changes this project; to leave the original alone use create_short, which makes a copy first.",
	input: shortInput,
	run: ({ editor, input, tx }) => {
		const project = requireProject({ editor });
		const from = project.settings.canvasSize;
		const before = mediaTimeToSeconds({
			time: editor.timeline.getTotalDuration(),
		});
		let cuts = 0;
		if (input.keepRanges) {
			const keep = input.keepRanges;
			if (keep.some((range) => range.start >= before))
				throw new AgentToolError({
					code: "OUT_OF_RANGE",
					message: `A keep range starts after the timeline ends (${before.toFixed(2)}s)`,
				});
			const removals = complementRanges({
				keep,
				duration: before,
				minGap: 0.05,
			});
			// Right to left so earlier times stay valid.
			for (const range of [...removals].reverse()) {
				removeTimeRangeTool.run({
					editor,
					input: removeTimeRangeTool.input.parse({ ...range, closeGap: true }),
					tx,
				});
				cuts++;
			}
		}
		const assets = editor.media.getAssets();
		const updates = reframePatches({
			tracks: requireTracks({ editor }),
			from,
			to: SHORT_CANVAS,
			fit: input.fit,
			mediaSize: (mediaId) => {
				const asset = assets.find((item) => item.id === mediaId);
				return asset?.width && asset.height
					? { width: asset.width, height: asset.height }
					: undefined;
			},
		});
		if (updates.length) tx.run(new UpdateElementsCommand({ updates }));
		tx.run(
			new UpdateProjectSettingsCommand({
				canvasSize: SHORT_CANVAS,
				canvasSizeMode: "preset",
				...(project.settings.canvasSize.width !== SHORT_CANVAS.width ||
				project.settings.canvasSize.height !== SHORT_CANVAS.height
					? { originalCanvasSize: project.settings.originalCanvasSize ?? from }
					: {}),
				...(input.background === "blur"
					? {
							background: {
								type: "blur" as const,
								blurIntensity: DEFAULT_BACKGROUND_BLUR_INTENSITY,
							},
						}
					: {}),
			}),
		);
		return {
			canvas: SHORT_CANVAS,
			fit: input.fit,
			cuts,
			reframedClips: updates.length,
			durationBefore: before,
			durationAfter: mediaTimeToSeconds({
				time: editor.timeline.getTotalDuration(),
			}),
		};
	},
});

export const createShortTool = defineJobTool({
	name: "create_short",
	description:
		"Make a vertical short as a NEW COPY of this project (the original is never changed): copies the project and its media, opens the copy in the editor, then applies make_short_format there (one undo step in the copy). Returns a job id; poll get_short_job. Afterwards your tools act on the copy. Take keepRanges from highlight suggestions (find_edit_suggestions with highlightQuery) after the user agrees.",
	input: shortInput.extend({
		name: z
			.string()
			.trim()
			.min(1)
			.max(100)
			.optional()
			.describe("Name of the copy"),
	}),
	run: ({ editor, input }) => shortJobs({ editor }).start(input),
});

export const getShortJobTool = defineReadTool({
	name: "get_short_job",
	description:
		"Status of create_short: running, complete (with the copy's projectId and the reframe/cut summary) or failed. Omit jobId for recent jobs.",
	input: z.object({ jobId: z.string().min(1).optional() }).strict(),
	run: ({ editor, input }) => {
		const jobs = shortJobs({ editor });
		return input.jobId
			? jobs.get({ jobId: input.jobId })
			: { jobs: jobs.list() };
	},
});
