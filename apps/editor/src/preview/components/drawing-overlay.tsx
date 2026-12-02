"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEditor } from "@/editor/use-editor";
import { commitStroke, eraseAlong } from "@/graphics/drawing-actions";
import { drawingSquare, strokeFromCanvasPoints } from "@/graphics/freehand";
import { HIGHLIGHTER_ALPHA } from "@/graphics/freehand";
import { useI18n } from "@/i18n/provider";
import type { MessageKey } from "@/i18n/messages";
import { type DrawTool, useDrawingStore } from "@/preview/drawing-store";
import { usePreviewViewport } from "./preview-viewport";

const TOOL_LABELS: Record<DrawTool, MessageKey> = {
	pen: "drawPen",
	highlighter: "drawHighlighter",
	eraser: "drawEraser",
};

type Point = { x: number; y: number };

/**
 * Draw mode (T4.2, D-031): captures pointer input over the preview. Pen and
 * highlighter strokes become one undo step each on the drawing clip at the
 * playhead; the eraser removes whole strokes it touches.
 */
export function DrawingOverlay() {
	const editor = useEditor();
	const viewport = usePreviewViewport();
	const { tool, color, widths } = useDrawingStore();
	const setTool = useDrawingStore((state) => state.setTool);
	const layerRef = useRef<HTMLDivElement>(null);
	const canvasPoints = useRef<Point[]>([]);
	const [screenPoints, setScreenPoints] = useState<Point[]>([]);
	const [scale, setScale] = useState(1);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setTool(null);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [setTool]);

	if (!tool) return null;
	const width = widths[tool];

	const local = (event: React.PointerEvent): Point => {
		const rect = layerRef.current?.getBoundingClientRect();
		return {
			x: event.clientX - (rect?.left ?? 0),
			y: event.clientY - (rect?.top ?? 0),
		};
	};
	const toCanvas = (event: React.PointerEvent) =>
		viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });

	const onPointerDown = (event: React.PointerEvent) => {
		if (event.button !== 0) return;
		const point = toCanvas(event);
		if (!point) return;
		// Screen px per canvas px, for drawing the live stroke at its real width.
		const other = viewport.screenToCanvas({
			clientX: event.clientX + 100,
			clientY: event.clientY,
		});
		if (other && other.x !== point.x) setScale(100 / (other.x - point.x));
		event.currentTarget.setPointerCapture(event.pointerId);
		canvasPoints.current = [point];
		setScreenPoints([local(event)]);
	};

	const onPointerMove = (event: React.PointerEvent) => {
		if (canvasPoints.current.length === 0) return;
		const point = toCanvas(event);
		if (!point) return;
		canvasPoints.current.push(point);
		setScreenPoints((points) => [...points, local(event)]);
	};

	const finish = () => {
		const points = canvasPoints.current;
		canvasPoints.current = [];
		setScreenPoints([]);
		if (points.length === 0) return;
		const { width: canvasWidth, height: canvasHeight } =
			editor.project.getActive().settings.canvasSize;
		if (tool === "eraser") {
			const square = drawingSquare({ canvasWidth, canvasHeight });
			eraseAlong({
				editor,
				eraser: points.flatMap((point) => [
					(point.x - square.left) / square.side,
					(point.y - square.top) / square.side,
				]),
				radius: width / 2 / square.side,
			});
			return;
		}
		const stroke = strokeFromCanvasPoints({
			points,
			tool,
			color,
			widthPx: width,
			canvasWidth,
			canvasHeight,
		});
		if (stroke) commitStroke({ editor, stroke });
	};

	const path = screenPoints
		.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
		.join(" ");

	return (
		<>
			<div
				ref={layerRef}
				role="application"
				aria-label="Drawing canvas"
				data-testid="drawing-layer"
				className="absolute inset-0 pointer-events-auto"
				style={{ cursor: tool === "eraser" ? "cell" : "crosshair" }}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={finish}
				onPointerCancel={finish}
			>
				{screenPoints.length > 0 && (
					<svg
						className="pointer-events-none absolute inset-0 size-full"
						aria-hidden
					>
						<title>Stroke preview</title>
						<path
							d={screenPoints.length === 1 ? `${path} l0.01 0` : path}
							fill="none"
							stroke={tool === "eraser" ? "#ffffff" : color}
							strokeOpacity={
								tool === "highlighter"
									? HIGHLIGHTER_ALPHA
									: tool === "eraser"
										? 0.5
										: 1
							}
							strokeWidth={Math.max(1, width * scale)}
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				)}
			</div>
			<DrawingToolbar />
		</>
	);
}

function DrawingToolbar() {
	const { t } = useI18n();
	const { tool, color, widths, setTool, setColor, setWidth } =
		useDrawingStore();
	if (!tool) return null;
	return (
		<div
			role="toolbar"
			aria-label={t("draw")}
			className="bg-background/95 absolute left-2 top-2 z-10 flex items-center gap-1.5 rounded-md border p-1.5 shadow-sm pointer-events-auto"
		>
			{(["pen", "highlighter", "eraser"] as const).map((option) => (
				<Button
					key={option}
					size="sm"
					variant={tool === option ? "secondary" : "ghost"}
					aria-pressed={tool === option}
					onClick={() => setTool(option)}
				>
					{t(TOOL_LABELS[option])}
				</Button>
			))}
			<input
				type="color"
				aria-label={t("drawColor")}
				value={color}
				disabled={tool === "eraser"}
				onChange={(event) => setColor(event.target.value)}
				className="h-7 w-8 cursor-pointer rounded border-0 bg-transparent p-0"
			/>
			<Input
				type="number"
				min={1}
				max={200}
				aria-label={t("drawSize")}
				value={widths[tool]}
				onChange={(event) => setWidth(Number(event.target.value) || 1)}
				className="h-7 w-16"
			/>
			<Button size="sm" variant="default" onClick={() => setTool(null)}>
				{t("drawDone")}
			</Button>
		</div>
	);
}
