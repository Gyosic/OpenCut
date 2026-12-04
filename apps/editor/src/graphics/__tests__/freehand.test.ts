import { afterAll, describe, expect, test } from "bun:test";
import { createCanvas, Path2D as SkiaPath2D } from "@napi-rs/canvas";
import {
	setupEditor,
	t,
	tracksOf,
	videoClip,
} from "@/agent/__tests__/fixtures";
import { createDefaultAgentToolRegistry } from "@/agent";
import type { GraphicElement } from "@/timeline";
import { getElementBounds } from "@/preview/element-bounds";
import { freehandGraphicDefinition } from "../definitions/freehand";
import { commitStroke, eraseAlong } from "../drawing-actions";
import {
	drawingSquare,
	drawingTransform,
	eraseStrokes,
	parseStrokes,
	serializeStrokes,
	strokeFromCanvasPoints,
	strokesBounds,
} from "../freehand";

const original = (globalThis as { Path2D?: unknown }).Path2D;
(globalThis as { Path2D?: unknown }).Path2D = SkiaPath2D;
afterAll(() => {
	(globalThis as { Path2D?: unknown }).Path2D = original;
});

const size = { canvasWidth: 1920, canvasHeight: 1080 };

/** Horizontal pen line across the canvas centre, in canvas px. */
const line = (y = 540, color = "#ff0000") =>
	strokeFromCanvasPoints({
		points: [
			{ x: 400, y },
			{ x: 960, y },
			{ x: 1500, y },
		],
		tool: "pen",
		color,
		widthPx: 20,
		...size,
	});

describe("freehand model (T4.2, D-031)", () => {
	test("the drawing square covers the canvas and maps canvas px to fractions", () => {
		expect(drawingSquare(size)).toEqual({ left: 0, top: -420, side: 1920 });
		expect(drawingTransform(size)).toEqual({
			scaleX: 1920 / 1080,
			scaleY: 1920 / 1080,
			position: { x: 0, y: 0 },
			rotate: 0,
		});
		const stroke = line();
		expect(stroke?.points.slice(0, 2)).toEqual([400 / 1920, 960 / 1920]);
		expect(stroke?.width).toBeCloseTo(20 / 1920, 6);
		const strokes = stroke ? [stroke] : [];
		expect(parseStrokes({ value: serializeStrokes({ strokes }) })).toEqual(
			strokes.map((s) => ({
				...s,
				width: Math.round(s.width * 1e4) / 1e4,
				points: s.points.map((p) => Math.round(p * 1e4) / 1e4),
			})),
		);
		expect(parseStrokes({ value: "not json" })).toEqual([]);
		expect(
			parseStrokes({ value: '[{"t":"pen","c":"red","w":-1,"p":[0.1]}]' }),
		).toEqual([]);
	});

	test("strokes render where they were drawn, highlighter translucent", () => {
		const canvas = createCanvas(1920, 1920);
		const ctx = canvas.getContext("2d");
		const pen = line(540, "#ff0000");
		const marker = strokeFromCanvasPoints({
			points: [
				{ x: 400, y: 800 },
				{ x: 1500, y: 800 },
			],
			tool: "highlighter",
			color: "#00ff00",
			widthPx: 40,
			...size,
		});
		freehandGraphicDefinition.render({
			ctx: ctx as never,
			params: {
				strokes: serializeStrokes({ strokes: [pen, marker] as never }),
			},
			width: 1920,
			height: 1920,
		});
		// Canvas y 540 is square y 960.
		expect(Array.from(ctx.getImageData(960, 960, 1, 1).data)).toEqual([
			255, 0, 0, 255,
		]);
		expect(ctx.getImageData(960, 1000, 1, 1).data[3]).toBe(0);
		const highlighted = ctx.getImageData(960, 1220, 1, 1).data;
		expect(highlighted[1]).toBe(255);
		expect(highlighted[3]).toBeGreaterThan(90);
		expect(highlighted[3]).toBeLessThan(115);
	});

	test("bounds and erasing work on whole strokes", () => {
		const a = line(300);
		const b = line(800);
		if (!a || !b) throw new Error("no stroke");
		const bounds = strokesBounds({ strokes: [a] });
		expect(bounds?.left).toBeCloseTo((400 - 10) / 1920, 6);
		expect(bounds?.width).toBeCloseTo((1100 + 20) / 1920, 6);
		const { kept, removed } = eraseStrokes({
			strokes: [a, b],
			eraser: [960 / 1920, (300 + 420) / 1920],
			radius: 5 / 1920,
		});
		expect(removed).toBe(1);
		expect(kept).toEqual([b]);
	});
});

describe("draw actions", () => {
	const setup = () =>
		setupEditor({ main: [videoClip({ id: "v1", start: 0, duration: 10 })] });
	const drawings = (editor: ReturnType<typeof setup>) =>
		tracksOf(editor).overlay.flatMap((track) =>
			track.type === "graphic" ? (track.elements as GraphicElement[]) : [],
		);
	const strokeCount = (element: GraphicElement) =>
		parseStrokes({ value: element.params.strokes }).length;

	test("strokes share one drawing clip at the playhead, one undo each", () => {
		const editor = setup();
		editor.playback.seek({ time: t(2) });
		const first = commitStroke({ editor, stroke: line(300) as never });
		expect(first.created).toBe(true);
		const second = commitStroke({ editor, stroke: line(700) as never });
		expect(second).toMatchObject({
			created: false,
			elementId: first.elementId,
		});
		const [drawing] = drawings(editor);
		expect(drawings(editor)).toHaveLength(1);
		expect(drawing.startTime).toBe(t(2));
		expect(strokeCount(drawing)).toBe(2);
		expect(editor.selection.getSelectedElements()[0]?.elementId).toBe(
			first.elementId,
		);
		// Hit-testing uses the strokes, not the whole canvas.
		const bounds = getElementBounds({
			element: drawing,
			canvasSize: { width: 1920, height: 1080 },
			localTime: 0,
		} as never);
		expect(bounds?.width).toBeCloseTo(1100 + 20, 0);
		expect(bounds?.height).toBeCloseTo(400 + 20, 0);

		// The agent sees a stroke count, not the raw path data.
		const timeline = createDefaultAgentToolRegistry().execute({
			editor,
			call: { name: "get_timeline", input: {} },
		});
		const text = JSON.stringify(timeline);
		expect(text).toContain('"strokes":2');
		expect(text).not.toContain('"p":[');

		editor.command.undo();
		expect(strokeCount(drawings(editor)[0])).toBe(1);
		editor.command.undo();
		expect(drawings(editor)).toHaveLength(0);
	});

	test("a moved drawing or another time gets a new clip", () => {
		const editor = setup();
		const first = commitStroke({ editor, stroke: line() as never });
		editor.playback.seek({ time: t(8) });
		expect(commitStroke({ editor, stroke: line() as never }).created).toBe(
			true,
		);
		editor.playback.seek({ time: t(1) });
		const track = tracksOf(editor).overlay.find((candidate) =>
			candidate.elements.some((element) => element.id === first.elementId),
		);
		editor.timeline.updateElements({
			updates: [
				{
					trackId: track?.id ?? "",
					elementId: first.elementId,
					patch: {
						transform: { ...drawingTransform(size), rotate: 15 },
					},
				},
			],
		});
		expect(commitStroke({ editor, stroke: line() as never }).created).toBe(
			true,
		);
	});

	test("erasing removes touched strokes in one step and deletes empty drawings", () => {
		const editor = setup();
		commitStroke({ editor, stroke: line(300) as never });
		commitStroke({ editor, stroke: line(800) as never });
		const at = (y: number) => [960 / 1920, (y + 420) / 1920];
		expect(eraseAlong({ editor, eraser: at(50), radius: 0.005 })).toBe(0);
		expect(eraseAlong({ editor, eraser: at(300), radius: 0.005 })).toBe(1);
		expect(strokeCount(drawings(editor)[0])).toBe(1);
		expect(eraseAlong({ editor, eraser: at(800), radius: 0.005 })).toBe(1);
		expect(drawings(editor)).toHaveLength(0);
		editor.command.undo();
		expect(strokeCount(drawings(editor)[0])).toBe(1);
	});
});
