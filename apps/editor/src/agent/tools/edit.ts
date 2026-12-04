import { z } from "zod";
import {
	DeleteElementsCommand,
	InsertElementCommand,
	MoveElementCommand,
	SplitElementsCommand,
	UpdateElementsCommand,
} from "@/commands/timeline";
import { RemoveTrackCommand } from "@/commands/timeline/track";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";
import { MAX_RETIME_RATE, MIN_RETIME_RATE } from "@/retime/rate";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import {
	buildTextElement,
	calculateTotalDuration,
	isRetimableElement,
	type SceneTracks,
	type TextElement,
	type TimelineElement,
	type TimelineTrack,
} from "@/timeline";
import {
	enforceMainTrackStart,
	validateElementTrackCompatibility,
} from "@/timeline/placement";
import type { MediaTime } from "@/wasm";
import { AgentNoChange, AgentToolError } from "../errors";
import {
	canvasSizeOf,
	describeElement,
	elementEnd,
	findElement,
	getProjectFps,
	listTracks,
	requireElement,
	requireTrack,
	requireTracks,
} from "../state";
import { frameTimeToSeconds, secondsToFrameTime } from "../time";
import type { AgentTransactionScope } from "../transaction";
import { defineEditTool } from "../types";

const clipId = z.string().min(1).describe("Clip id from get_timeline");
const seconds = z.number().finite().min(0);
const hexColor = z
	.string()
	.regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "Use #RRGGBB or #RRGGBBAA");

function currentTracks({ editor }: { editor: EditorCore }): SceneTracks {
	return requireTracks({ editor });
}

function mapTracks({
	tracks,
	trackIds,
	map,
}: {
	tracks: SceneTracks;
	trackIds: Set<string>;
	map: (elements: TimelineElement[]) => TimelineElement[];
}): SceneTracks {
	const apply = <TTrack extends TimelineTrack>(track: TTrack): TTrack =>
		trackIds.has(track.id)
			? ({ ...track, elements: map(track.elements) } as TTrack)
			: track;
	return {
		overlay: tracks.overlay.map(apply),
		main: apply(tracks.main),
		audio: tracks.audio.map(apply),
	};
}

/** Clips on `trackIds` that strictly contain `time` (a split there is meaningful). */
function clipsCrossing({
	tracks,
	trackIds,
	time,
}: {
	tracks: SceneTracks;
	trackIds: Set<string>;
	time: MediaTime;
}): Array<{ trackId: string; elementId: string }> {
	return listTracks({ tracks })
		.filter(({ track }) => trackIds.has(track.id))
		.flatMap(({ track }) =>
			track.elements
				.filter(
					(element) =>
						element.startTime < time && time < elementEnd({ element }),
				)
				.map((element) => ({ trackId: track.id, elementId: element.id })),
		);
}

function findOverlap({
	track,
	start,
	end,
	excludeId,
}: {
	track: TimelineTrack;
	start: number;
	end: number;
	excludeId?: string;
}): TimelineElement | undefined {
	return track.elements.find(
		(element) =>
			element.id !== excludeId &&
			start < elementEnd({ element }) &&
			element.startTime < end,
	);
}

/** Shift clips starting at/after `from` on one track by `delta` ticks. */
function shiftFollowing({
	tx,
	editor,
	trackId,
	from,
	delta,
}: {
	tx: AgentTransactionScope;
	editor: EditorCore;
	trackId: string;
	from: number;
	delta: number;
}): number {
	if (delta === 0) return 0;
	const before = currentTracks({ editor });
	let shifted = 0;
	const after = mapTracks({
		tracks: before,
		trackIds: new Set([trackId]),
		map: (elements) =>
			elements.map((element) => {
				if (element.startTime < from) return element;
				shifted++;
				return {
					...element,
					startTime: Math.max(0, element.startTime + delta) as MediaTime,
				};
			}),
	});
	if (shifted > 0) tx.run(new TracksSnapshotCommand(before, after));
	return shifted;
}

export const splitClipTool = defineEditTool({
	name: "split_clip",
	description:
		"Split one clip into two at a timeline time (seconds). The time must fall strictly inside the clip. Returns the ids of the left and right parts.",
	input: z.object({
		clipId,
		time: seconds.describe("Timeline time in seconds"),
	}),
	run: ({ editor, input, tx }) => {
		const fps = getProjectFps({ editor });
		const tracks = currentTracks({ editor });
		const { track, element } = requireElement({ tracks, clipId: input.clipId });
		const time = secondsToFrameTime({
			seconds: input.time,
			fps,
			field: "time",
		});
		if (time <= element.startTime || time >= elementEnd({ element })) {
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: `Split time must be strictly inside the clip (${frameTimeToSeconds({ time: element.startTime })}s–${frameTimeToSeconds({ time: elementEnd({ element }) as MediaTime })}s)`,
				details: { time: input.time },
			});
		}
		const command = tx.run(
			new SplitElementsCommand({
				elements: [{ trackId: track.id, elementId: element.id }],
				splitTime: time,
			}),
		);
		const right = command.getRightSideElements()[0];
		return { leftClipId: element.id, rightClipId: right?.elementId ?? null };
	},
});

export const splitAtTimeTool = defineEditTool({
	name: "split_at_time",
	description:
		"Split every clip that spans the given timeline time (seconds), optionally limited to some tracks. Like a razor cut across the timeline.",
	input: z.object({
		time: seconds,
		trackIds: z
			.array(z.string())
			.optional()
			.describe("Limit to these tracks; default all tracks"),
	}),
	run: ({ editor, input, tx }) => {
		const fps = getProjectFps({ editor });
		const tracks = currentTracks({ editor });
		const trackIds = resolveTrackIds({ tracks, trackIds: input.trackIds });
		const time = secondsToFrameTime({
			seconds: input.time,
			fps,
			field: "time",
		});
		const targets = clipsCrossing({ tracks, trackIds, time });
		if (targets.length === 0) {
			throw new AgentNoChange("No clip spans that time");
		}
		const command = tx.run(
			new SplitElementsCommand({ elements: targets, splitTime: time }),
		);
		return {
			splitCount: targets.length,
			rightClipIds: command.getRightSideElements().map((ref) => ref.elementId),
		};
	},
});

export const deleteClipsTool = defineEditTool({
	name: "delete_clips",
	description:
		"Delete whole clips by id. With ripple=true, later clips on the same track move left to close each gap. To cut a time range instead of whole clips, use remove_time_range.",
	input: z.object({
		clipIds: z.array(clipId).min(1),
		ripple: z.boolean().default(false),
	}),
	run: ({ editor, input, tx }) => {
		const before = currentTracks({ editor });
		const refs = [...new Set(input.clipIds)].map((id) => {
			const { track } = requireElement({ tracks: before, clipId: id });
			return { trackId: track.id, elementId: id };
		});
		tx.run(new DeleteElementsCommand({ elements: refs }));
		if (input.ripple) {
			const after = currentTracks({ editor });
			const adjustments = computeRippleAdjustments({
				beforeTracks: before,
				afterTracks: after,
			});
			if (adjustments.length > 0) {
				tx.run(
					new TracksSnapshotCommand(
						after,
						applyRippleAdjustments({ tracks: after, adjustments }),
					),
				);
			}
		}
		return { deletedCount: refs.length };
	},
});

export const removeTimeRangeTool = defineEditTool({
	name: "remove_time_range",
	description:
		"Cut a time range [start, end) (seconds) out of the timeline: clips crossing the range are split at its edges, the parts inside are removed and, with closeGap=true (default), everything after the range moves left so audio and video stay in sync. Applies to all tracks unless trackIds is given. Use for removing silences, mistakes or unwanted sections. Source media is never modified.",
	input: z
		.object({
			start: seconds,
			end: seconds,
			trackIds: z.array(z.string()).optional(),
			closeGap: z.boolean().default(true),
		})
		.refine((value) => value.end > value.start, {
			message: "end must be greater than start",
			path: ["end"],
		}),
	run: ({ editor, input, tx }) => {
		const fps = getProjectFps({ editor });
		const initial = currentTracks({ editor });
		const trackIds = resolveTrackIds({
			tracks: initial,
			trackIds: input.trackIds,
		});
		const start = secondsToFrameTime({
			seconds: input.start,
			fps,
			field: "start",
		});
		const requestedEnd = secondsToFrameTime({
			seconds: input.end,
			fps,
			field: "end",
		});
		const total = calculateTotalDuration({ tracks: initial });
		if (start >= total) {
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: `start is beyond the end of the timeline (${frameTimeToSeconds({ time: total })}s)`,
			});
		}
		const end = (requestedEnd > total ? total : requestedEnd) as MediaTime;
		if (end <= start) {
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "The range is shorter than one frame",
			});
		}

		for (const edge of [start, end]) {
			const crossing = clipsCrossing({
				tracks: currentTracks({ editor }),
				trackIds,
				time: edge,
			});
			if (crossing.length > 0) {
				tx.run(
					new SplitElementsCommand({ elements: crossing, splitTime: edge }),
				);
			}
		}

		const afterSplit = currentTracks({ editor });
		const inside = listTracks({ tracks: afterSplit })
			.filter(({ track }) => trackIds.has(track.id))
			.flatMap(({ track }) =>
				track.elements
					.filter(
						(element) =>
							element.startTime >= start && elementEnd({ element }) <= end,
					)
					.map((element) => ({ trackId: track.id, elementId: element.id })),
			);
		if (inside.length > 0) {
			tx.run(new DeleteElementsCommand({ elements: inside }));
		}

		let shiftedCount = 0;
		if (input.closeGap) {
			const length = end - start;
			const beforeShift = currentTracks({ editor });
			const afterShift = mapTracks({
				tracks: beforeShift,
				trackIds,
				map: (elements) =>
					elements.map((element) => {
						if (element.startTime < end) return element;
						shiftedCount++;
						return {
							...element,
							startTime: (element.startTime - length) as MediaTime,
						};
					}),
			});
			if (shiftedCount > 0) {
				tx.run(new TracksSnapshotCommand(beforeShift, afterShift));
			}
		}

		if (inside.length === 0 && shiftedCount === 0) {
			throw new AgentNoChange("No clip content inside that range");
		}

		return {
			removedSeconds: frameTimeToSeconds({ time: (end - start) as MediaTime }),
			removedClipPieces: inside.length,
			shiftedClips: shiftedCount,
		};
	},
});

export const moveClipTool = defineEditTool({
	name: "move_clip",
	description:
		"Move a clip to a new start time (seconds), optionally onto another compatible track. Fails with CONFLICT instead of overlapping another clip. The main track's first clip always starts at 0.",
	input: z.object({
		clipId,
		start: seconds,
		trackId: z
			.string()
			.optional()
			.describe("Target track; default the current one"),
	}),
	run: ({ editor, input, tx }) => {
		const fps = getProjectFps({ editor });
		const tracks = currentTracks({ editor });
		const source = requireElement({ tracks, clipId: input.clipId });
		const target = input.trackId
			? requireTrack({ tracks, trackId: input.trackId })
			: { track: source.track, role: source.role };
		const compatibility = validateElementTrackCompatibility({
			element: source.element,
			track: target.track,
		});
		if (!compatibility.isValid) {
			throw new AgentToolError({
				code: "CONFLICT",
				message:
					compatibility.errorMessage ??
					`A ${source.element.type} clip cannot go on a ${target.track.type} track`,
			});
		}
		const requested = secondsToFrameTime({
			seconds: input.start,
			fps,
			field: "start",
		});
		const start = enforceMainTrackStart({
			tracks,
			targetTrackId: target.track.id,
			requestedStartTime: requested,
			excludeElementId: source.element.id,
		});
		const overlap = findOverlap({
			track: target.track,
			start,
			end: start + source.element.duration,
			excludeId: source.element.id,
		});
		if (overlap) {
			throw new AgentToolError({
				code: "CONFLICT",
				message: `The new position overlaps clip "${overlap.name}" (${overlap.id})`,
				details: {
					overlappingClip: describeElement({
						element: overlap,
						trackId: target.track.id,
					}),
				},
			});
		}
		if (
			target.track.id === source.track.id &&
			start === source.element.startTime
		) {
			throw new AgentNoChange("Clip is already there");
		}
		tx.run(
			new MoveElementCommand({
				moves: [
					{
						sourceTrackId: source.track.id,
						targetTrackId: target.track.id,
						elementId: source.element.id,
						newStartTime: start,
					},
				],
			}),
		);
		return {
			clipId: source.element.id,
			trackId: target.track.id,
			start: frameTimeToSeconds({ time: start }),
		};
	},
});

export const setClipSpeedTool = defineEditTool({
	name: "set_clip_speed",
	description: `Change playback speed of a video or audio clip (rate ${MIN_RETIME_RATE}–${MAX_RETIME_RATE}; 2 = twice as fast, 0.5 = slow motion). The clip's timeline duration changes accordingly. With ripple=true (default) later clips on the same track move to follow; with ripple=false the call fails if the clip would overlap the next one.`,
	input: z.object({
		clipId,
		rate: z.number().min(MIN_RETIME_RATE).max(MAX_RETIME_RATE),
		maintainPitch: z.boolean().default(true),
		ripple: z.boolean().default(true),
	}),
	run: ({ editor, input, tx }) => {
		const tracks = currentTracks({ editor });
		const { track, element } = requireElement({ tracks, clipId: input.clipId });
		if (!isRetimableElement(element)) {
			throw new AgentToolError({
				code: "UNSUPPORTED",
				message: `Speed cannot be changed on a ${element.type} clip`,
			});
		}
		const oldEnd = elementEnd({ element });
		tx.run(
			new UpdateElementsCommand({
				updates: [
					{
						trackId: track.id,
						elementId: element.id,
						patch: {
							retime: { rate: input.rate, maintainPitch: input.maintainPitch },
						},
					},
				],
			}),
		);
		const updated = requireElement({
			tracks: currentTracks({ editor }),
			clipId: element.id,
		});
		const newEnd = elementEnd({ element: updated.element });
		if (input.ripple) {
			shiftFollowing({
				tx,
				editor,
				trackId: track.id,
				from: oldEnd,
				delta: newEnd - oldEnd,
			});
		} else {
			const overlap = findOverlap({
				track: updated.track,
				start: updated.element.startTime,
				end: newEnd,
				excludeId: element.id,
			});
			if (overlap) {
				throw new AgentToolError({
					code: "CONFLICT",
					message: `The slower clip would overlap "${overlap.name}" (${overlap.id}); retry with ripple=true`,
				});
			}
		}
		return describeElement({
			element: updated.element,
			trackId: track.id,
			canvasSize: canvasSizeOf({ editor }),
		});
	},
});

export const setClipPropertiesTool = defineEditTool({
	name: "set_clip_properties",
	description:
		"Set visual/audio properties of a clip. Audio (video/audio clips): volumeDb is gain in decibels (0 = original, -6 ≈ half as loud, -60 = silent, max +20; use muted to silence), muted, fadeIn/fadeOut in seconds from the clip's start/end (0 removes the fade). Visual clips: opacity (0–1), hidden, position (canvas pixels from center), scale and rotation (degrees). Only the given fields change. For loudness matching use normalize_loudness.",
	input: z
		.object({
			clipId,
			volumeDb: z.number().min(VOLUME_DB_MIN).max(VOLUME_DB_MAX).optional(),
			muted: z.boolean().optional(),
			fadeIn: seconds.optional().describe("Fade-in length in seconds"),
			fadeOut: seconds.optional().describe("Fade-out length in seconds"),
			opacity: z.number().min(0).max(1).optional(),
			hidden: z.boolean().optional(),
			position: z.object({ x: z.number(), y: z.number() }).optional(),
			scale: z.number().positive().max(20).optional(),
			rotation: z.number().min(-3600).max(3600).optional(),
		})
		.refine(
			(value) => Object.keys(value).some((key) => key !== "clipId"),
			"Provide at least one property to change",
		),
	run: ({ editor, input, tx }) => {
		const tracks = currentTracks({ editor });
		const { track, element } = requireElement({ tracks, clipId: input.clipId });
		const patch: Record<string, unknown> = {};
		const unsupported: string[] = [];

		const audioCapable = element.type === "video" || element.type === "audio";
		const visual = "transform" in element;
		const hideable = element.type !== "audio" && element.type !== "effect";
		const setIfSupported = ({
			field,
			value,
			supported,
		}: {
			field: string;
			value: unknown;
			supported: boolean;
		}) => {
			if (value === undefined) return;
			if (supported) {
				patch[field] = value;
			} else {
				unsupported.push(field);
			}
		};
		setIfSupported({
			field: "volume",
			value: input.volumeDb,
			supported: audioCapable,
		});
		if (input.fadeIn !== undefined || input.fadeOut !== undefined) {
			if (!audioCapable) {
				unsupported.push("fadeIn/fadeOut");
			} else {
				const fps = getProjectFps({ editor });
				const fade = (value: number | undefined, field: string) => {
					if (value === undefined) return undefined;
					const time = secondsToFrameTime({ seconds: value, fps, field });
					return time > 0 ? time : undefined;
				};
				const fadeIn =
					input.fadeIn === undefined
						? element.fadeIn
						: fade(input.fadeIn, "fadeIn");
				const fadeOut =
					input.fadeOut === undefined
						? element.fadeOut
						: fade(input.fadeOut, "fadeOut");
				if ((fadeIn ?? 0) + (fadeOut ?? 0) > element.duration) {
					throw new AgentToolError({
						code: "OUT_OF_RANGE",
						message: `fadeIn + fadeOut must fit in the clip (${frameTimeToSeconds({ time: element.duration })}s)`,
					});
				}
				if (input.fadeIn !== undefined) patch.fadeIn = fadeIn;
				if (input.fadeOut !== undefined) patch.fadeOut = fadeOut;
			}
		}
		setIfSupported({
			field: "muted",
			value: input.muted,
			supported: audioCapable,
		});
		setIfSupported({
			field: "opacity",
			value: input.opacity,
			supported: visual,
		});
		setIfSupported({
			field: "hidden",
			value: input.hidden,
			supported: hideable,
		});
		if (
			input.position !== undefined ||
			input.scale !== undefined ||
			input.rotation !== undefined
		) {
			if (!visual) {
				unsupported.push("position/scale/rotation");
			} else {
				const current = element.transform;
				patch.transform = {
					...current,
					position: input.position ?? current.position,
					scaleX: input.scale ?? current.scaleX,
					scaleY: input.scale ?? current.scaleY,
					rotate: input.rotation ?? current.rotate,
				};
			}
		}
		if (unsupported.length > 0) {
			throw new AgentToolError({
				code: "UNSUPPORTED",
				message: `Not applicable to a ${element.type} clip: ${unsupported.join(", ")}`,
			});
		}
		tx.run(
			new UpdateElementsCommand({
				updates: [
					{
						trackId: track.id,
						elementId: element.id,
						patch: patch as Partial<TimelineElement>,
					},
				],
			}),
		);
		const updated = requireElement({
			tracks: currentTracks({ editor }),
			clipId: element.id,
		});
		return describeElement({
			element: updated.element,
			trackId: track.id,
			canvasSize: canvasSizeOf({ editor }),
		});
	},
});

const textStyle = {
	fontSize: z
		.number()
		.min(1)
		.max(120)
		.optional()
		.describe(
			"Relative size, not pixels: glyph height is about fontSize × canvas height ÷ 90 (1080p: 15, the default, is about 180 px). Captions 4–7, titles 8–15, one big word 18–30. The result's style.fontSizePx and box show the real size",
		),
	fontFamily: z.string().min(1).optional(),
	color: hexColor.optional(),
	fontWeight: z.enum(["normal", "bold"]).optional(),
	fontStyle: z.enum(["normal", "italic"]).optional(),
	textAlign: z.enum(["left", "center", "right"]).optional(),
	backgroundColor: hexColor
		.nullable()
		.optional()
		.describe("Box behind the text; null removes it"),
	position: z
		.object({ x: z.number(), y: z.number() })
		.optional()
		.describe("Canvas pixels from the center"),
};

function textStylePatch({
	input,
	current,
}: {
	input: {
		fontSize?: number;
		fontFamily?: string;
		color?: string;
		fontWeight?: "normal" | "bold";
		fontStyle?: "normal" | "italic";
		textAlign?: "left" | "center" | "right";
		backgroundColor?: string | null;
		position?: { x: number; y: number };
	};
	current: Pick<TextElement, "background" | "transform">;
}): Partial<TextElement> {
	const patch: Partial<TextElement> = {};
	if (input.fontSize !== undefined) patch.fontSize = input.fontSize;
	if (input.fontFamily !== undefined) patch.fontFamily = input.fontFamily;
	if (input.color !== undefined) patch.color = input.color;
	if (input.fontWeight !== undefined) patch.fontWeight = input.fontWeight;
	if (input.fontStyle !== undefined) patch.fontStyle = input.fontStyle;
	if (input.textAlign !== undefined) patch.textAlign = input.textAlign;
	if (input.backgroundColor !== undefined) {
		patch.background =
			input.backgroundColor === null
				? { ...current.background, enabled: false }
				: {
						...current.background,
						enabled: true,
						color: input.backgroundColor,
					};
	}
	if (input.position !== undefined) {
		patch.transform = { ...current.transform, position: input.position };
	}
	return patch;
}

export const addTextTool = defineEditTool({
	name: "add_text",
	description:
		"Add a text/caption clip showing `text` from `start` for `duration` seconds. Placed on a free text track (created if needed) unless trackId is given. Returns the new clip.",
	input: z.object({
		text: z.string().min(1),
		start: seconds,
		duration: z.number().positive().max(3600),
		trackId: z.string().optional(),
		...textStyle,
	}),
	run: ({ editor, input, tx }) => {
		const fps = getProjectFps({ editor });
		const tracks = currentTracks({ editor });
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
		if (duration <= 0) {
			throw new AgentToolError({
				code: "OUT_OF_RANGE",
				message: "duration is shorter than one frame",
			});
		}
		if (input.trackId) {
			const { track } = requireTrack({ tracks, trackId: input.trackId });
			if (track.type !== "text") {
				throw new AgentToolError({
					code: "CONFLICT",
					message: `Track "${track.id}" is a ${track.type} track, not a text track`,
				});
			}
			const overlap = findOverlap({ track, start, end: start + duration });
			if (overlap) {
				throw new AgentToolError({
					code: "CONFLICT",
					message: `The text would overlap "${overlap.name}" (${overlap.id}) on that track`,
				});
			}
		}
		const base = buildTextElement({
			raw: { content: input.text, name: input.text.slice(0, 40), duration },
			startTime: start,
		});
		const baseText = base as Omit<TextElement, "id">;
		const styled: Omit<TextElement, "id"> = {
			...baseText,
			...textStylePatch({ input, current: baseText }),
		};
		const command = tx.run(
			new InsertElementCommand({
				element: styled,
				placement: input.trackId
					? { mode: "explicit", trackId: input.trackId }
					: { mode: "auto", trackType: "text" },
			}),
		);
		const inserted = findElement({
			tracks: currentTracks({ editor }),
			clipId: command.getElementId(),
		});
		if (!inserted) {
			throw new AgentToolError({
				code: "CONFLICT",
				message: "The text clip could not be placed on the timeline",
			});
		}
		return describeElement({
			element: inserted.element,
			trackId: inserted.track.id,
			canvasSize: canvasSizeOf({ editor }),
		});
	},
});

export const updateTextTool = defineEditTool({
	name: "update_text",
	description:
		"Change the text and/or style of existing text clips. Pass several clipIds to restyle many captions at once (e.g. all subtitles white with a black box). Changing text never cuts video.",
	input: z
		.object({
			clipIds: z.array(clipId).min(1),
			text: z.string().min(1).optional(),
			...textStyle,
		})
		.refine(
			(value) => Object.keys(value).some((key) => key !== "clipIds"),
			"Provide text or at least one style field",
		),
	run: ({ editor, input, tx }) => {
		const tracks = currentTracks({ editor });
		const updates = [...new Set(input.clipIds)].map((id) => {
			const { track, element } = requireElement({ tracks, clipId: id });
			if (element.type !== "text") {
				throw new AgentToolError({
					code: "UNSUPPORTED",
					message: `Clip "${id}" is a ${element.type} clip, not text`,
				});
			}
			const patch: Partial<TextElement> = textStylePatch({
				input,
				current: element,
			});
			if (input.text !== undefined) patch.content = input.text;
			return {
				trackId: track.id,
				elementId: element.id,
				patch: patch as Partial<TimelineElement>,
			};
		});
		tx.run(new UpdateElementsCommand({ updates }));
		return { updatedCount: updates.length };
	},
});

export const removeTrackTool = defineEditTool({
	name: "remove_track",
	description:
		"Remove an overlay or audio track together with all its clips. The main video track cannot be removed.",
	input: z.object({ trackId: z.string().min(1) }),
	run: ({ editor, input, tx }) => {
		const tracks = currentTracks({ editor });
		const { track, role } = requireTrack({ tracks, trackId: input.trackId });
		if (role === "main") {
			throw new AgentToolError({
				code: "UNSUPPORTED",
				message: "The main track cannot be removed",
			});
		}
		tx.run(new RemoveTrackCommand(track.id));
		return {
			removedTrackId: track.id,
			removedClipCount: track.elements.length,
		};
	},
});

function resolveTrackIds({
	tracks,
	trackIds,
}: {
	tracks: SceneTracks;
	trackIds?: string[];
}): Set<string> {
	if (!trackIds || trackIds.length === 0) {
		return new Set(listTracks({ tracks }).map(({ track }) => track.id));
	}
	for (const trackId of trackIds) requireTrack({ tracks, trackId });
	return new Set(trackIds);
}
