import { z } from "zod";
import { UpdateElementsCommand } from "@/commands/timeline";
import {
	buildDefaultEffectInstance,
	effectsRegistry,
	registerDefaultEffects,
} from "@/effects";
import type { Effect } from "@/effects/types";
import type { TimelineElement } from "@/timeline";
import { isVisualElement } from "@/timeline/element-utils";
import { AgentNoChange, AgentToolError } from "../errors";
import {
	canvasSizeOf,
	describeElement,
	requireElement,
	requireTracks,
} from "../state";
import { defineEditTool } from "../types";
import { validateParamValues } from "./params";

registerDefaultEffects();

const EFFECT_TYPES = ["mosaic", "color-correction", "blur"] as const;

const effect = z
	.enum(EFFECT_TYPES)
	.describe(
		"mosaic: pixelate the clip or a region (params blockSize 2–200 px at 1920 wide, shape rectangle|ellipse, x, y, width, height in % of the clip; default whole clip). color-correction: brightness, contrast, saturation -100–100 (0 = unchanged, saturation -100 = greyscale), hue -180–180 degrees. blur: intensity.",
	);

const clipIds = z.array(z.string().min(1)).min(1).max(100);

function requireVisualClips({
	editor,
	ids,
}: {
	editor: Parameters<typeof requireTracks>[0]["editor"];
	ids: string[];
}) {
	const tracks = requireTracks({ editor });
	return ids.map((clipId) => {
		const { track, element } = requireElement({ tracks, clipId });
		if (!isVisualElement(element))
			throw new AgentToolError({
				code: "UNSUPPORTED",
				message: `Clip ${clipId} is a ${element.type} clip; effects apply to video, image, text, sticker and graphic clips`,
			});
		return { track, element };
	});
}

function describeClips({
	editor,
	ids,
}: {
	editor: Parameters<typeof requireTracks>[0]["editor"];
	ids: string[];
}) {
	const tracks = requireTracks({ editor });
	return ids.map((clipId) => {
		const { track, element } = requireElement({ tracks, clipId });
		return describeElement({
			element,
			trackId: track.id,
			canvasSize: canvasSizeOf({ editor }),
		});
	});
}

export const applyEffectTool = defineEditTool({
	name: "apply_effect",
	description:
		"Apply a visual effect to clips (mosaic/pixelate to hide a face or plate, colour correction, blur). If a clip already has that effect its params are updated, otherwise the effect is added. All clips change in one undoable step; params not given keep their current or default values. To follow a moving subject, split the clip or keyframe the region in the editor.",
	input: z.object({
		clipIds,
		effect,
		params: z
			.record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
			.optional(),
	}),
	run: ({ editor, input, tx }) => {
		const definition = effectsRegistry.get(input.effect);
		const values = validateParamValues({
			subject: input.effect,
			definitions: definition.params,
			values: input.params ?? {},
		});
		const clips = requireVisualClips({ editor, ids: input.clipIds });
		const updates = clips.flatMap(({ track, element }) => {
			const effects: Effect[] = element.effects ?? [];
			const existing = effects.find((item) => item.type === input.effect);
			const next = existing
				? effects.map((item) =>
						item === existing
							? {
									...item,
									enabled: true,
									params: { ...item.params, ...values },
								}
							: item,
					)
				: [
						...effects,
						(() => {
							const instance = buildDefaultEffectInstance({
								effectType: input.effect,
							});
							return {
								...instance,
								params: { ...instance.params, ...values },
							};
						})(),
					];
			if (JSON.stringify(next) === JSON.stringify(effects)) return [];
			return [
				{
					trackId: track.id,
					elementId: element.id,
					patch: { effects: next } as Partial<TimelineElement>,
				},
			];
		});
		if (updates.length === 0)
			throw new AgentNoChange("The clips already have that effect");
		tx.run(new UpdateElementsCommand({ updates }));
		return { clips: describeClips({ editor, ids: input.clipIds }) };
	},
});

export const removeEffectTool = defineEditTool({
	name: "remove_effect",
	description:
		"Remove an effect type (mosaic, color-correction, blur) from clips in one undoable step.",
	input: z.object({ clipIds, effect }),
	run: ({ editor, input, tx }) => {
		const clips = requireVisualClips({ editor, ids: input.clipIds });
		const updates = clips.flatMap(({ track, element }) => {
			const effects: Effect[] = element.effects ?? [];
			const next = effects.filter((item) => item.type !== input.effect);
			if (next.length === effects.length) return [];
			return [
				{
					trackId: track.id,
					elementId: element.id,
					patch: { effects: next } as Partial<TimelineElement>,
				},
			];
		});
		if (updates.length === 0)
			throw new AgentNoChange(`None of the clips has a ${input.effect} effect`);
		tx.run(new UpdateElementsCommand({ updates }));
		return { clips: describeClips({ editor, ids: input.clipIds }) };
	},
});
