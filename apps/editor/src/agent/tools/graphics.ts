import { z } from "zod";
import {
	InsertElementCommand,
	UpdateElementsCommand,
} from "@/commands/timeline";
import {
	getGraphicDefinition,
	graphicsRegistry,
	registerDefaultGraphics,
} from "@/graphics";
import type { GraphicDefinition } from "@/graphics";
import type { ParamValues } from "@/params";
import type { GraphicElement, TimelineElement } from "@/timeline";
import { buildGraphicElement } from "@/timeline/element-utils";
import { AgentNoChange, AgentToolError } from "../errors";
import {
	describeElement,
	elementEnd,
	findElement,
	getProjectFps,
	requireElement,
	requireTrack,
	requireTracks,
} from "../state";
import { secondsToFrameTime } from "../time";
import { defineEditTool } from "../types";

registerDefaultGraphics();

const shape = z
	.enum(["arrow", "speech-bubble", "rectangle", "ellipse", "polygon", "star"])
	.describe(
		"arrow: arrow/line/curved arrow pointing right before rotation (params color, thickness 2–80, heads end|both|none, headSize 1.5–6, bend -100–100, dashed). speech-bubble: params style rounded|oval|thought, tail bottom-left|bottom-center|bottom-right|top-left|top-right|none, fill, stroke, strokeWidth 0–40; put an add_text clip on top for the words. rectangle/ellipse/polygon/star: fill, stroke, strokeWidth (polygon sides, star points/depth, rectangle cornerRadius).",
	);
const params = z
	.record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
	.describe("Shape parameters; omitted ones keep their defaults");
const transform = {
	position: z
		.object({ x: z.number(), y: z.number() })
		.optional()
		.describe("Canvas pixels from the center"),
	scale: z
		.number()
		.positive()
		.max(20)
		.optional()
		.describe("Uniform scale; the shape is 512 px at scale 1"),
	scaleX: z.number().positive().max(20).optional(),
	scaleY: z.number().positive().max(20).optional(),
	rotation: z
		.number()
		.min(-3600)
		.max(3600)
		.optional()
		.describe("Degrees clockwise. An arrow points right at 0, down at 90"),
};

/** Check given params against the shape's definition (type, range, options). */
export function validateGraphicParams({
	definition,
	values,
}: {
	definition: GraphicDefinition;
	values: ParamValues;
}): ParamValues {
	const problems: string[] = [];
	for (const [key, value] of Object.entries(values)) {
		const param = definition.params.find((candidate) => candidate.key === key);
		if (!param) {
			problems.push(
				`unknown param "${key}" (allowed: ${definition.params.map((candidate) => candidate.key).join(", ")})`,
			);
			continue;
		}
		if (param.type === "number") {
			if (typeof value !== "number" || !Number.isFinite(value))
				problems.push(`${key} must be a number`);
			else if (
				(param.min !== undefined && value < param.min) ||
				(param.max !== undefined && value > param.max)
			)
				problems.push(`${key} must be between ${param.min} and ${param.max}`);
		} else if (param.type === "boolean") {
			if (typeof value !== "boolean")
				problems.push(`${key} must be true or false`);
		} else if (param.type === "color") {
			if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value))
				problems.push(`${key} must be a #RRGGBB color`);
		} else if (param.type === "select") {
			if (!param.options.some((option) => option.value === value))
				problems.push(
					`${key} must be one of ${param.options.map((option) => option.value).join(", ")}`,
				);
		}
	}
	if (problems.length > 0)
		throw new AgentToolError({
			code: "INVALID_INPUT",
			message: `Invalid ${definition.id} params: ${problems.join("; ")}`,
		});
	return values;
}

function transformPatch({
	input,
	current,
}: {
	input: {
		position?: { x: number; y: number };
		scale?: number;
		scaleX?: number;
		scaleY?: number;
		rotation?: number;
	};
	current: GraphicElement["transform"];
}): GraphicElement["transform"] {
	return {
		...current,
		position: input.position ?? current.position,
		scaleX: input.scaleX ?? input.scale ?? current.scaleX,
		scaleY: input.scaleY ?? input.scale ?? current.scaleY,
		rotate: input.rotation ?? current.rotate,
	};
}

export const addGraphicTool = defineEditTool({
	name: "add_graphic",
	description:
		"Add an annotation graphic (arrow, line, curved arrow, speech bubble or basic shape) from `start` for `duration` seconds on a graphics track (created if needed). Position/scale/rotation place it on the canvas. Returns the new clip; restyle later with update_graphic, move or fade with set_clip_properties.",
	input: z.object({
		shape,
		start: z.number().finite().min(0),
		duration: z.number().positive().max(3600),
		params: params.optional(),
		...transform,
		opacity: z.number().min(0).max(1).optional(),
		trackId: z.string().optional(),
	}),
	run: ({ editor, input, tx }) => {
		const fps = getProjectFps({ editor });
		const tracks = requireTracks({ editor });
		const definition = getGraphicDefinition({ definitionId: input.shape });
		const values = validateGraphicParams({
			definition,
			values: input.params ?? {},
		});
		const start = secondsToFrameTime({
			seconds: input.start,
			fps,
			field: "start",
		});
		const duration = secondsToFrameTime({
			seconds: input.duration,
			fps,
			field: "duration",
		});
		if (duration <= 0)
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "duration is shorter than one frame",
			});
		if (input.trackId) {
			const { track } = requireTrack({ tracks, trackId: input.trackId });
			if (track.type !== "graphic")
				throw new AgentToolError({
					code: "CONFLICT",
					message: `Track "${track.id}" is a ${track.type} track, not a graphics track`,
				});
			const overlap = track.elements.find(
				(element) =>
					start < elementEnd({ element }) &&
					element.startTime < start + duration,
			);
			if (overlap)
				throw new AgentToolError({
					code: "CONFLICT",
					message: `The graphic would overlap "${overlap.name}" (${overlap.id}) on that track`,
				});
		}
		const base = buildGraphicElement({
			definitionId: definition.id,
			name: definition.name,
			startTime: start,
			params: values,
		});
		const element = {
			...base,
			duration,
			transform: transformPatch({ input, current: base.transform }),
			...(input.opacity !== undefined ? { opacity: input.opacity } : {}),
		};
		const command = tx.run(
			new InsertElementCommand({
				element,
				placement: input.trackId
					? { mode: "explicit", trackId: input.trackId }
					: { mode: "auto", trackType: "graphic" },
			}),
		);
		const inserted = findElement({
			tracks: requireTracks({ editor }),
			clipId: command.getElementId(),
		});
		if (!inserted)
			throw new AgentToolError({
				code: "CONFLICT",
				message: "The graphic could not be placed on the timeline",
			});
		return describeElement({
			element: inserted.element,
			trackId: inserted.track.id,
		});
	},
});

export const updateGraphicTool = defineEditTool({
	name: "update_graphic",
	description:
		"Change shape params (e.g. arrow color/bend/heads, bubble tail/style) and/or position, scale, rotation of existing graphic clips. Several clipIds share the same change. Params are checked against each clip's shape.",
	input: z
		.object({
			clipIds: z.array(z.string().min(1)).min(1).max(100),
			params: params.optional(),
			...transform,
		})
		.refine(
			(value) => Object.keys(value).some((key) => key !== "clipIds"),
			"Provide params or a transform to change",
		),
	run: ({ editor, input, tx }) => {
		const tracks = requireTracks({ editor });
		const updates = input.clipIds.map((clipId) => {
			const { track, element } = requireElement({ tracks, clipId });
			if (element.type !== "graphic")
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip ${clipId} is a ${element.type} clip, not a graphic`,
				});
			const definition = graphicsRegistry.get(element.definitionId);
			const values = validateGraphicParams({
				definition,
				values: input.params ?? {},
			});
			const patch: Partial<GraphicElement> = {
				params: { ...element.params, ...values },
				transform: transformPatch({ input, current: element.transform }),
			};
			return {
				trackId: track.id,
				elementId: element.id,
				patch: patch as Partial<TimelineElement>,
				changed:
					JSON.stringify(patch.params) !== JSON.stringify(element.params) ||
					JSON.stringify(patch.transform) !== JSON.stringify(element.transform),
			};
		});
		const changed = updates.filter((update) => update.changed);
		if (changed.length === 0)
			throw new AgentNoChange("The graphics already look like that");
		tx.run(
			new UpdateElementsCommand({
				updates: changed.map(({ trackId, elementId, patch }) => ({
					trackId,
					elementId,
					patch,
				})),
			}),
		);
		const after = requireTracks({ editor });
		return {
			clips: input.clipIds.map((clipId) => {
				const { track, element } = requireElement({ tracks: after, clipId });
				return describeElement({ element, trackId: track.id });
			}),
		};
	},
});
