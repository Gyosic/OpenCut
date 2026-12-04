import { z } from "zod";
import { UpdateElementsCommand } from "@/commands/timeline";
import { stylePresets } from "@/presets/library";
import {
	STYLE_GROUPS,
	type StylePreset,
	StylePresetError,
	capturePreset,
	presetPatch,
} from "@/presets/style-presets";
import { generateUUID } from "@/utils/id";
import { AgentNoChange, AgentToolError } from "../errors";
import {
	canvasSizeOf,
	describeElement,
	requireElement,
	requireTracks,
} from "../state";
import { defineEditTool, defineJobTool, defineReadTool } from "../types";

const groups = z
	.array(z.enum(STYLE_GROUPS))
	.min(1)
	.optional()
	.describe(
		"text = font/size/colour/background/alignment; look = opacity, blend mode, effects; transform = position/scale/rotation; audio = volume, mute, fades. Default: all the clip has",
	);

function summary(preset: StylePreset) {
	return {
		id: preset.id,
		name: preset.name,
		sourceType: preset.sourceType,
		groups: Object.keys(preset.groups),
		createdAt: preset.createdAt,
		...(preset.groups.text
			? {
					text: {
						fontFamily: preset.groups.text.fontFamily,
						fontSize: preset.groups.text.fontSize,
						color: preset.groups.text.color,
					},
				}
			: {}),
		...(preset.groups.look
			? { effects: preset.groups.look.effects.map((effect) => effect.type) }
			: {}),
	};
}

const asToolError = (error: unknown): never => {
	if (error instanceof StylePresetError)
		throw new AgentToolError({ code: error.code, message: error.message });
	if (error instanceof RangeError)
		throw new AgentToolError({ code: "OUT_OF_RANGE", message: error.message });
	throw error;
};

/** Missing optional fields read as these values. */
const FIELD_DEFAULTS: Record<string, unknown> = {
	blendMode: "normal",
	volume: 0,
	muted: false,
	fadeIn: 0,
	fadeOut: 0,
};
const withoutIds = (effects: unknown) =>
	((effects as Array<{ id: string }> | undefined) ?? []).map(
		({ id: _id, ...rest }) => rest,
	);

/** Would the patch change how the clip looks or sounds? (Effect ids ignored.) */
function patchChanges({
	element,
	patch,
}: {
	element: object;
	patch: object;
}): boolean {
	const current = element as Record<string, unknown>;
	return Object.entries(patch).some(([key, value]) => {
		if (key === "animations") return false;
		if (key === "effects")
			return (
				JSON.stringify(withoutIds(value)) !==
				JSON.stringify(withoutIds(current.effects))
			);
		return (
			JSON.stringify(value) !==
			JSON.stringify(current[key] ?? FIELD_DEFAULTS[key])
		);
	});
}

function requirePreset(idOrName: string): StylePreset {
	const preset = stylePresets().find({ idOrName });
	if (!preset)
		throw new AgentToolError({
			code: "NOT_FOUND",
			message: `No style preset "${idOrName}"; list_style_presets shows the saved ones`,
		});
	return preset;
}

export const listStylePresetsTool = defineReadTool({
	name: "list_style_presets",
	description:
		"List the user's saved clip style presets (shared across projects in this browser) with their style groups.",
	input: z.object({}).strict(),
	run: () => ({ presets: stylePresets().list().map(summary) }),
});

export const saveStylePresetTool = defineJobTool({
	name: "save_style_preset",
	description:
		"Save a clip's style as a reusable preset (the user's library, not the project; not undoable). Copies style only, never content, media or timing; keyframes are not copied. Saving under an existing name replaces that preset.",
	input: z
		.object({
			clipId: z.string().min(1),
			name: z.string().trim().min(1).max(60),
			groups,
		})
		.strict(),
	run: ({ editor, input }) => {
		const { element } = requireElement({
			tracks: requireTracks({ editor }),
			clipId: input.clipId,
		});
		try {
			const { preset, replaced } = stylePresets().save({
				preset: capturePreset({
					element,
					name: input.name,
					groups: input.groups,
					id: generateUUID(),
				}),
			});
			return { ...summary(preset), replaced };
		} catch (error) {
			return asToolError(error);
		}
	},
});

export const applyStylePresetTool = defineEditTool({
	name: "apply_style_preset",
	description:
		"Give clips a saved style preset (by id or name) in ONE undo step. Each clip takes only the groups its type supports (text style only on text clips, audio only on video/audio); a clip that can take none of them fails the call with UNSUPPORTED. Replacing effects drops that clip's effect keyframes. Content and timing never change.",
	input: z
		.object({
			preset: z.string().min(1).describe("Preset id or name"),
			clipIds: z.array(z.string().min(1)).min(1).max(200),
			groups,
		})
		.strict(),
	run: ({ editor, input, tx }) => {
		const preset = requirePreset(input.preset);
		const tracks = requireTracks({ editor });
		const results = [...new Set(input.clipIds)].map((clipId) => {
			const { track, element } = requireElement({ tracks, clipId });
			let result: ReturnType<typeof presetPatch>;
			try {
				result = presetPatch({
					preset,
					element,
					groups: input.groups,
					makeId: generateUUID,
				});
			} catch (error) {
				return asToolError(error);
			}
			if (result.applied.length === 0)
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Preset "${preset.name}" has no style a ${element.type} clip (${clipId}) can take (preset groups: ${Object.keys(preset.groups).join(", ")})`,
				});
			const changed = patchChanges({ element, patch: result.patch });
			return {
				track,
				element,
				...result,
				changed,
			};
		});
		const updates = results.filter((result) => result.changed);
		if (updates.length === 0)
			throw new AgentNoChange(
				`The clips already have the "${preset.name}" style`,
			);
		tx.run(
			new UpdateElementsCommand({
				updates: updates.map(({ track, element, patch }) => ({
					trackId: track.id,
					elementId: element.id,
					patch,
				})),
			}),
		);
		const after = requireTracks({ editor });
		return {
			preset: preset.name,
			clips: results.map(({ element, applied, changed }) => {
				const located = requireElement({ tracks: after, clipId: element.id });
				return {
					...describeElement({
						element: located.element,
						trackId: located.track.id,
						canvasSize: canvasSizeOf({ editor }),
					}),
					appliedGroups: applied,
					changed,
				};
			}),
		};
	},
});

export const deleteStylePresetTool = defineJobTool({
	name: "delete_style_preset",
	description:
		"Delete a saved style preset (by id or name) from the user's library. Clips styled with it keep their look. Not undoable.",
	input: z.object({ preset: z.string().min(1) }).strict(),
	run: ({ input }) => {
		const preset = requirePreset(input.preset);
		stylePresets().remove({ id: preset.id });
		return { deleted: preset.name };
	},
});
