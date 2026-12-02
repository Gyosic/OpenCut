import { z } from "zod";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import type { ElementAnimations } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { isVisualElement } from "@/timeline/element-utils";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";

registerDefaultEffects();

/**
 * Reusable clip styles (T5.5, D-040). A preset copies a clip's look, not its
 * content or timing: text style, opacity/blend/effects, placement, and audio
 * level/fades. Keyframes are not copied (they are tied to clip time).
 */
export const STYLE_GROUPS = ["text", "look", "transform", "audio"] as const;
export type StyleGroup = (typeof STYLE_GROUPS)[number];

const color = z.string().max(64);
const textStyle = z.object({
	fontSize: z.number().positive().max(2000),
	fontFamily: z.string().min(1).max(200),
	color,
	background: z
		.object({
			enabled: z.boolean(),
			color,
			cornerRadius: z.number().min(0).max(1000).optional(),
			paddingX: z.number().min(0).max(1000).optional(),
			paddingY: z.number().min(0).max(1000).optional(),
			offsetX: z.number().min(-10000).max(10000).optional(),
			offsetY: z.number().min(-10000).max(10000).optional(),
		})
		.strip(),
	textAlign: z.enum(["left", "center", "right"]),
	fontWeight: z.enum(["normal", "bold"]),
	fontStyle: z.enum(["normal", "italic"]),
	textDecoration: z.enum(["none", "underline", "line-through"]),
	letterSpacing: z.number().min(-1000).max(1000).optional(),
	lineHeight: z.number().min(0).max(20).optional(),
});
const look = z.object({
	opacity: z.number().min(0).max(1),
	blendMode: z.string().max(32).optional(),
	effects: z
		.array(
			z.object({
				type: z.string().min(1).max(64),
				enabled: z.boolean(),
				params: z.record(
					z.string(),
					z.union([z.number(), z.string(), z.boolean()]),
				),
			}),
		)
		.max(20),
});
const transform = z.object({
	scaleX: z.number().positive().max(100),
	scaleY: z.number().positive().max(100),
	position: z.object({ x: z.number().finite(), y: z.number().finite() }),
	rotate: z.number().min(-36000).max(36000),
});
const audio = z.object({
	volume: z.number().finite(),
	muted: z.boolean(),
	/** Seconds. */
	fadeIn: z.number().min(0).max(3600),
	fadeOut: z.number().min(0).max(3600),
});

export const stylePresetSchema = z.object({
	id: z.string().min(1).max(100),
	name: z.string().trim().min(1).max(60),
	version: z.literal(1),
	createdAt: z.string(),
	sourceType: z.string(),
	groups: z
		.object({
			text: textStyle.optional(),
			look: look.optional(),
			transform: transform.optional(),
			audio: audio.optional(),
		})
		.refine(
			(groups) => Object.keys(groups).length > 0,
			"A preset needs a style group",
		),
});
export type StylePreset = z.infer<typeof stylePresetSchema>;

/** Groups a clip type can give or take. */
export function groupsForType(type: TimelineElement["type"]): StyleGroup[] {
	const groups: StyleGroup[] = [];
	if (type === "text") groups.push("text");
	if (isVisualElement({ type } as TimelineElement) && type !== "effect")
		groups.push("look", "transform");
	if (type === "video" || type === "audio") groups.push("audio");
	return groups;
}

export class StylePresetError extends Error {
	constructor(
		readonly code: "UNSUPPORTED" | "INVALID_INPUT",
		message: string,
	) {
		super(message);
	}
}

/** Capture the chosen (default: every available) style groups of a clip. */
export function capturePreset({
	element,
	name,
	groups,
	id,
	now = new Date(),
}: {
	element: TimelineElement;
	name: string;
	groups?: StyleGroup[];
	id: string;
	now?: Date;
}): StylePreset {
	const available = groupsForType(element.type);
	const wanted = groups ?? available;
	const missing = wanted.filter((group) => !available.includes(group));
	if (missing.length || wanted.length === 0)
		throw new StylePresetError(
			"UNSUPPORTED",
			`A ${element.type} clip has no ${missing.join("/") || "style"} to save (available: ${available.join(", ") || "none"})`,
		);
	const captured: StylePreset["groups"] = {};
	if (wanted.includes("text") && element.type === "text")
		captured.text = textStyle.parse(element);
	if (wanted.includes("look") && "opacity" in element)
		captured.look = {
			opacity: element.opacity,
			...(element.blendMode ? { blendMode: element.blendMode } : {}),
			effects: (("effects" in element ? element.effects : undefined) ?? []).map(
				(effect) => ({
					type: effect.type,
					enabled: effect.enabled,
					params: { ...effect.params },
				}),
			),
		};
	if (wanted.includes("transform") && "transform" in element)
		captured.transform = structuredClone(element.transform);
	if (
		wanted.includes("audio") &&
		(element.type === "video" || element.type === "audio")
	)
		captured.audio = {
			volume: element.volume ?? 0,
			muted: element.muted ?? false,
			fadeIn: element.fadeIn ? mediaTimeToSeconds({ time: element.fadeIn }) : 0,
			fadeOut: element.fadeOut
				? mediaTimeToSeconds({ time: element.fadeOut })
				: 0,
		};
	return stylePresetSchema.parse({
		id,
		name,
		version: 1,
		createdAt: now.toISOString(),
		sourceType: element.type,
		groups: captured,
	});
}

/** Drop keyframes of effects that are being replaced. */
function withoutEffectAnimations(
	animations: ElementAnimations | undefined,
): ElementAnimations | undefined {
	if (!animations) return animations;
	const bindings = { ...animations.bindings };
	const channels = { ...animations.channels };
	for (const [path, binding] of Object.entries(animations.bindings)) {
		if (!path.startsWith("effects.") || !binding) continue;
		for (const component of binding.components)
			delete channels[component.channelId];
		delete bindings[path];
	}
	return { bindings, channels };
}

/**
 * The patch that gives `element` the preset's style. Only groups the clip
 * type supports (and `groups`, when given) are applied.
 */
export function presetPatch({
	preset,
	element,
	groups,
	makeId,
}: {
	preset: StylePreset;
	element: TimelineElement;
	groups?: StyleGroup[];
	makeId: () => string;
}): { patch: Partial<TimelineElement>; applied: StyleGroup[] } {
	const supported = groupsForType(element.type);
	const applied = STYLE_GROUPS.filter(
		(group) =>
			preset.groups[group] !== undefined &&
			supported.includes(group) &&
			(!groups || groups.includes(group)),
	);
	const patch: Record<string, unknown> = {};
	const {
		text,
		look: lookStyle,
		transform: place,
		audio: sound,
	} = preset.groups;
	if (applied.includes("text") && text)
		Object.assign(patch, structuredClone(text));
	if (applied.includes("look") && lookStyle) {
		const unknown = lookStyle.effects.find(
			(effect) => !effectsRegistry.has(effect.type),
		);
		if (unknown)
			throw new StylePresetError(
				"UNSUPPORTED",
				`Preset effect "${unknown.type}" is not available in this editor`,
			);
		patch.opacity = lookStyle.opacity;
		patch.blendMode = lookStyle.blendMode ?? "normal";
		patch.effects = lookStyle.effects.map((effect) => ({
			id: makeId(),
			type: effect.type,
			enabled: effect.enabled,
			params: { ...effect.params },
		}));
		if ("animations" in element && element.animations)
			patch.animations = withoutEffectAnimations(element.animations);
	}
	if (applied.includes("transform") && place)
		patch.transform = structuredClone(place);
	if (applied.includes("audio") && sound) {
		const duration = mediaTimeToSeconds({ time: element.duration });
		patch.volume = sound.volume;
		patch.muted = sound.muted;
		patch.fadeIn = mediaTimeFromSeconds({
			seconds: Math.min(sound.fadeIn, duration),
		});
		patch.fadeOut = mediaTimeFromSeconds({
			seconds: Math.min(sound.fadeOut, duration),
		});
	}
	return { patch: patch as Partial<TimelineElement>, applied };
}
