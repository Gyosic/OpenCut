import { z } from "zod";
import {
	ANIMATION_PROPERTY_PATHS,
	type AnimationPath,
} from "@/animation/types";
import type { SerializedProject } from "@/services/storage/types";
import { ANALYSIS_LIMITS } from "@/project/analyses";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import type { MediaTime } from "@/wasm";

const n = z.number().finite();
const tick = n
	.int()
	.nonnegative()
	.safe()
	.transform((value) => value as MediaTime);
const id = z
	.string()
	.min(1)
	.max(256)
	.regex(/^[a-zA-Z0-9_-]+$/);
const date = z.iso.datetime();
const params = z.record(z.string(), z.union([n, z.string(), z.boolean()]));
const vector = z.object({ x: n, y: n });
const transform = z.object({
	scaleX: n,
	scaleY: n,
	position: vector,
	rotate: n,
});
const textStyle = {
	content: z.string(),
	fontSize: n.positive(),
	fontFamily: z.string(),
	fontWeight: z.enum(["normal", "bold"]),
	fontStyle: z.enum(["normal", "italic"]),
	textDecoration: z.enum(["none", "underline", "line-through"]),
	letterSpacing: n.optional(),
	lineHeight: n.optional(),
};
const handle = z.object({
	dt: n
		.int()
		.safe()
		.transform((value) => value as MediaTime),
	dv: n,
});
const path = z.custom<AnimationPath>(
	(value) =>
		typeof value === "string" &&
		(ANIMATION_PROPERTY_PATHS.some((entry) => entry === value) ||
			/^params\..+/.test(value) ||
			/^effects\..+\.params\..+/.test(value)),
);
const component = z.object({ key: z.literal("value"), channelId: id });
const animations = z.object({
	bindings: z.record(
		z.string(),
		z.discriminatedUnion("kind", [
			z.object({
				path,
				kind: z.literal("number"),
				components: z.array(component),
			}),
			z.object({
				path,
				kind: z.literal("discrete"),
				components: z.array(component),
			}),
			z.object({
				path,
				kind: z.literal("vector2"),
				components: z.array(
					z.object({ key: z.enum(["x", "y"]), channelId: id }),
				),
			}),
			z.object({
				path,
				kind: z.literal("color"),
				colorSpace: z.literal("srgb-linear"),
				components: z.array(
					z.object({ key: z.enum(["r", "g", "b", "a"]), channelId: id }),
				),
			}),
		]),
	),
	channels: z.record(
		z.string(),
		z.discriminatedUnion("kind", [
			z.object({
				kind: z.literal("scalar"),
				keys: z.array(
					z.object({
						id,
						time: tick,
						value: n,
						leftHandle: handle.optional(),
						rightHandle: handle.optional(),
						segmentToNext: z.enum(["step", "linear", "bezier"]),
						tangentMode: z.enum(["auto", "aligned", "broken", "flat"]),
					}),
				),
				extrapolation: z
					.object({
						before: z.enum(["hold", "linear"]),
						after: z.enum(["hold", "linear"]),
					})
					.optional(),
			}),
			z.object({
				kind: z.literal("discrete"),
				keys: z.array(
					z.object({
						id,
						time: tick,
						value: z.union([z.string(), z.boolean()]),
					}),
				),
			}),
		]),
	),
});
const maskBase = {
	feather: n,
	inverted: z.boolean(),
	strokeColor: z.string(),
	strokeWidth: n,
	strokeAlign: z.enum(["inside", "center", "outside"]),
	centerX: n,
	centerY: n,
	rotation: n,
};
const masks = z.array(
	z.discriminatedUnion("type", [
		z.object({ id, type: z.literal("split"), params: z.object(maskBase) }),
		z.object({
			id,
			type: z.enum([
				"cinematic-bars",
				"rectangle",
				"ellipse",
				"heart",
				"diamond",
				"star",
			]),
			params: z.object({ ...maskBase, width: n, height: n, scale: n }),
		}),
		z.object({
			id,
			type: z.literal("text"),
			params: z.object({
				...maskBase,
				...textStyle,
				letterSpacing: n,
				lineHeight: n,
				scale: n,
			}),
		}),
		z.object({
			id,
			type: z.literal("custom"),
			params: z.object({
				...maskBase,
				scale: n,
				closed: z.boolean(),
				path: z.array(
					z.object({ id, x: n, y: n, inX: n, inY: n, outX: n, outY: n }),
				),
			}),
		}),
	]),
);
const base = {
	id,
	name: z.string(),
	startTime: tick,
	duration: tick,
	trimStart: tick,
	trimEnd: tick,
	sourceDuration: tick.optional(),
	animations: animations.optional(),
};
const visual = {
	...base,
	hidden: z.boolean().optional(),
	transform,
	opacity: n.min(0).max(1),
	blendMode: z
		.enum([
			"normal",
			"darken",
			"multiply",
			"color-burn",
			"lighten",
			"screen",
			"plus-lighter",
			"color-dodge",
			"overlay",
			"soft-light",
			"hard-light",
			"difference",
			"exclusion",
			"hue",
			"saturation",
			"color",
			"luminosity",
		])
		.optional(),
	effects: z
		.array(z.object({ id, type: z.string(), params, enabled: z.boolean() }))
		.optional(),
};
const retime = z
	.object({ rate: n.positive(), maintainPitch: z.boolean().optional() })
	.optional();
const transitionIn = z.object({
	type: z.enum(["crossfade", "dip"]),
	duration: tick,
});
const video = z.object({
	...visual,
	type: z.literal("video"),
	mediaId: id,
	masks: masks.optional(),
	volume: n.optional(),
	muted: z.boolean().optional(),
	fadeIn: tick.optional(),
	fadeOut: tick.optional(),
	transitionIn: transitionIn.optional(),
	isSourceAudioEnabled: z.boolean().optional(),
	retime,
});
const image = z.object({
	...visual,
	type: z.literal("image"),
	mediaId: id,
	transitionIn: transitionIn.optional(),
	masks: masks.optional(),
});
const audio = z.object({
	...base,
	type: z.literal("audio"),
	sourceType: z.literal("upload"),
	mediaId: id,
	volume: n,
	muted: z.boolean().optional(),
	fadeIn: tick.optional(),
	fadeOut: tick.optional(),
	retime,
});
const text = z.object({
	...visual,
	...textStyle,
	type: z.literal("text"),
	color: z.string(),
	textAlign: z.enum(["left", "center", "right"]),
	background: z.object({
		enabled: z.boolean(),
		color: z.string(),
		cornerRadius: n.optional(),
		paddingX: n.optional(),
		paddingY: n.optional(),
		offsetX: n.optional(),
		offsetY: n.optional(),
	}),
});
const graphic = z.object({
	...visual,
	type: z.literal("graphic"),
	definitionId: z.string(),
	params,
	masks: masks.optional(),
});
const sticker = z.object({
	...visual,
	type: z.literal("sticker"),
	stickerId: z.string(),
	intrinsicWidth: n.optional(),
	intrinsicHeight: n.optional(),
});
const effect = z.object({
	...base,
	type: z.literal("effect"),
	effectType: z.string(),
	params,
});
const track = { id, name: z.string() };
const videoTrack = z.object({
	...track,
	type: z.literal("video"),
	elements: z.array(z.union([video, image])),
	muted: z.boolean(),
	hidden: z.boolean(),
});
const audioTrack = z.object({
	...track,
	type: z.literal("audio"),
	elements: z.array(audio),
	muted: z.boolean(),
});
const size = z.object({
	width: n.int().positive().max(16384),
	height: n.int().positive().max(16384),
});

// Strip fields outside the project contract, including runtime audio buffers.
export const projectSchema = z.object({
	metadata: z.object({
		id,
		name: z.string(),
		thumbnail: z.string().optional(),
		duration: tick,
		createdAt: date,
		updatedAt: date,
	}),
	version: z.literal(CURRENT_PROJECT_VERSION),
	currentSceneId: id,
	settings: z.object({
		fps: z.object({
			numerator: n.int().positive(),
			denominator: n.int().positive(),
		}),
		canvasSize: size,
		canvasSizeMode: z.enum(["preset", "custom"]).optional(),
		lastCustomCanvasSize: size.nullable().optional(),
		originalCanvasSize: size.nullable().optional(),
		background: z.discriminatedUnion("type", [
			z.object({ type: z.literal("color"), color: z.string() }),
			z.object({ type: z.literal("blur"), blurIntensity: n }),
		]),
	}),
	analyses: z
		.array(
			z.object({
				id,
				mediaId: id,
				kind: z.literal("visual-description"),
				schemaVersion: z.literal(1),
				origin: z.enum(["ai", "user"]),
				model: z.string().max(ANALYSIS_LIMITS.model),
				createdAt: date,
				sceneJobId: z.string().max(200).optional(),
				language: z.string().max(35).optional(),
				segments: z
					.array(
						z
							.object({
								start: n.nonnegative(),
								end: n.positive(),
								text: z.string().min(1).max(ANALYSIS_LIMITS.text),
								confidence: n.min(0).max(1),
							})
							.refine((segment) => segment.end > segment.start),
					)
					.min(1)
					.max(ANALYSIS_LIMITS.segments),
			}),
		)
		.max(ANALYSIS_LIMITS.analyses)
		.optional(),
	timelineViewState: z
		.object({
			zoomLevel: n.positive(),
			scrollLeft: n.nonnegative(),
			playheadTime: tick,
		})
		.optional(),
	scenes: z
		.array(
			z.object({
				id,
				name: z.string(),
				isMain: z.boolean(),
				createdAt: date,
				updatedAt: date,
				bookmarks: z.array(
					z.object({
						time: tick,
						note: z.string().optional(),
						color: z.string().optional(),
						duration: tick.optional(),
					}),
				),
				tracks: z.object({
					main: videoTrack,
					audio: z.array(audioTrack),
					overlay: z.array(
						z.union([
							videoTrack,
							z.object({
								...track,
								type: z.literal("text"),
								elements: z.array(text),
								hidden: z.boolean(),
							}),
							z.object({
								...track,
								type: z.literal("graphic"),
								elements: z.array(z.union([graphic, sticker])),
								hidden: z.boolean(),
							}),
							z.object({
								...track,
								type: z.literal("effect"),
								elements: z.array(effect),
								hidden: z.boolean(),
							}),
						]),
					),
				}),
			}),
		)
		.min(1),
}) satisfies z.ZodType<SerializedProject>;

export const assetSchema = z.object({
	id,
	name: z.string(),
	type: z.enum(["video", "audio", "image"]),
	size: n.int().nonnegative().safe(),
	lastModified: n.int().nonnegative(),
	mimeType: z.string(),
	width: n.positive().optional(),
	height: n.positive().optional(),
	duration: n.nonnegative().optional(),
	fps: n.positive().optional(),
	hasAudio: z.boolean().optional(),
	ephemeral: z.boolean().optional(),
	thumbnailUrl: z.string().startsWith("data:image/").optional(),
	chunks: z.array(z.string().regex(/^[a-f0-9]{64}$/)),
});
export const manifestSchema = z.object({
	format: z.literal("opencut-project"),
	version: z.literal(1),
	project: projectSchema,
	assets: z.array(assetSchema),
});
export type ArchiveManifest = z.infer<typeof manifestSchema>;
