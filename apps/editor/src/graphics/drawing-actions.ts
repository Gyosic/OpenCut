import { BatchCommand } from "@/commands/batch-command";
import {
	DeleteElementsCommand,
	InsertElementCommand,
	UpdateElementsCommand,
} from "@/commands/timeline";
import type { EditorCore } from "@/core";
import type { GraphicElement, TimelineElement } from "@/timeline";
import { buildGraphicElement } from "@/timeline/element-utils";
import {
	drawingTransform,
	eraseStrokes,
	FREEHAND_DEFINITION_ID,
	type FreehandStroke,
	isFullCanvasTransform,
	parseStrokes,
	serializeStrokes,
} from "./freehand";

type DrawingRef = { trackId: string; element: GraphicElement };

function canvasSize({ editor }: { editor: EditorCore }) {
	const { width, height } = editor.project.getActive().settings.canvasSize;
	return { canvasWidth: width, canvasHeight: height };
}

/**
 * Full-canvas drawing clips visible at the playhead, selected ones first.
 * Clips that were moved, scaled or rotated are left alone: new strokes in
 * canvas pixels would not line up with them.
 */
export function activeDrawings({
	editor,
}: {
	editor: EditorCore;
}): DrawingRef[] {
	const time = editor.playback.getCurrentTime();
	const size = canvasSize({ editor });
	const selected = new Set(
		editor.selection.getSelectedElements().map((ref) => ref.elementId),
	);
	const tracks = editor.scenes.getActiveScene().tracks;
	const found: DrawingRef[] = [];
	for (const track of tracks.overlay) {
		if (track.type !== "graphic" || track.hidden) continue;
		for (const element of track.elements) {
			if (element.type !== "graphic") continue;
			if (element.definitionId !== FREEHAND_DEFINITION_ID) continue;
			if (element.hidden) continue;
			if (
				time < element.startTime ||
				time >= element.startTime + element.duration
			)
				continue;
			if (!isFullCanvasTransform({ transform: element.transform, ...size }))
				continue;
			found.push({ trackId: track.id, element });
		}
	}
	return found.sort(
		(a, b) =>
			Number(selected.has(b.element.id)) - Number(selected.has(a.element.id)),
	);
}

/**
 * Add one stroke as one undo step: appended to the drawing clip at the
 * playhead, or a new drawing clip (default length) starting there.
 */
export function commitStroke({
	editor,
	stroke,
}: {
	editor: EditorCore;
	stroke: FreehandStroke;
}): { trackId: string; elementId: string; created: boolean } {
	const [target] = activeDrawings({ editor });
	if (target) {
		const strokes = [
			...parseStrokes({ value: target.element.params.strokes }),
			stroke,
		];
		editor.command.execute({
			command: new UpdateElementsCommand({
				updates: [
					{
						trackId: target.trackId,
						elementId: target.element.id,
						patch: {
							params: {
								...target.element.params,
								strokes: serializeStrokes({ strokes }),
							},
						} as Partial<TimelineElement>,
					},
				],
			}),
		});
		return {
			trackId: target.trackId,
			elementId: target.element.id,
			created: false,
		};
	}

	const base = buildGraphicElement({
		definitionId: FREEHAND_DEFINITION_ID,
		name: "Drawing",
		startTime: editor.playback.getCurrentTime(),
		params: { strokes: serializeStrokes({ strokes: [stroke] }) },
	});
	const command = new InsertElementCommand({
		element: { ...base, transform: drawingTransform(canvasSize({ editor })) },
		placement: { mode: "auto", trackType: "graphic" },
	});
	editor.command.execute({ command });
	const elementId = command.getElementId();
	const track = editor.scenes
		.getActiveScene()
		.tracks.overlay.find((candidate) =>
			candidate.elements.some((element) => element.id === elementId),
		);
	if (track) {
		editor.selection.setSelectedElements({
			elements: [{ trackId: track.id, elementId }],
		});
	}
	return { trackId: track?.id ?? "", elementId, created: true };
}

/**
 * Remove every stroke the eraser path touches in the drawings at the
 * playhead, as one undo step. A drawing left empty is deleted.
 */
export function eraseAlong({
	editor,
	eraser,
	radius,
}: {
	editor: EditorCore;
	/** Flat [x, y, …] in fractions of the drawing square. */
	eraser: number[];
	/** Fraction of the drawing square. */
	radius: number;
}): number {
	let removed = 0;
	const updates: Array<{
		trackId: string;
		elementId: string;
		patch: Partial<TimelineElement>;
	}> = [];
	const deletions: Array<{ trackId: string; elementId: string }> = [];
	for (const { trackId, element } of activeDrawings({ editor })) {
		const strokes = parseStrokes({ value: element.params.strokes });
		const result = eraseStrokes({ strokes, eraser, radius });
		if (result.removed === 0) continue;
		removed += result.removed;
		if (result.kept.length === 0) {
			deletions.push({ trackId, elementId: element.id });
		} else {
			updates.push({
				trackId,
				elementId: element.id,
				patch: {
					params: {
						...element.params,
						strokes: serializeStrokes({ strokes: result.kept }),
					},
				} as Partial<TimelineElement>,
			});
		}
	}
	if (removed === 0) return 0;
	const commands = [
		...(updates.length > 0 ? [new UpdateElementsCommand({ updates })] : []),
		...(deletions.length > 0
			? [new DeleteElementsCommand({ elements: deletions })]
			: []),
	];
	editor.command.execute({
		command: commands.length === 1 ? commands[0] : new BatchCommand(commands),
	});
	return removed;
}
