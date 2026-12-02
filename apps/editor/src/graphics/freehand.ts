/**
 * Freehand drawing model (T4.2, D-031). A drawing clip is a graphic whose
 * square source covers the whole canvas (side = max(W, H), centred), so
 * strokes are stored in canvas-independent fractions of that square and the
 * clip needs no transform to line up with what was drawn.
 */

export type FreehandTool = "pen" | "highlighter";

export interface FreehandStroke {
	tool: FreehandTool;
	color: string;
	/** Line width as a fraction of the square side. */
	width: number;
	/** Flat [x0, y0, x1, y1, …] in fractions of the square side. */
	points: number[];
}

export const FREEHAND_DEFINITION_ID = "freehand";
export const FREEHAND_SOURCE_SIZE = 2048;
export const HIGHLIGHTER_ALPHA = 0.4;

const round = (value: number) => Math.round(value * 10000) / 10000;

export function serializeStrokes({
	strokes,
}: {
	strokes: FreehandStroke[];
}): string {
	return JSON.stringify(
		strokes.map((stroke) => ({
			t: stroke.tool,
			c: stroke.color,
			w: round(stroke.width),
			p: stroke.points.map(round),
		})),
	);
}

const parsedCache = new Map<string, FreehandStroke[]>();

export function parseStrokes({ value }: { value: unknown }): FreehandStroke[] {
	if (typeof value !== "string" || value.length === 0) return [];
	const cached = parsedCache.get(value);
	if (cached) return cached;
	let strokes: FreehandStroke[] = [];
	try {
		const raw = JSON.parse(value) as Array<Record<string, unknown>>;
		strokes = raw.flatMap((item) => {
			const points = Array.isArray(item.p)
				? (item.p as unknown[]).filter(
						(n): n is number => typeof n === "number" && Number.isFinite(n),
					)
				: [];
			if (points.length < 2) return [];
			return [
				{
					tool: item.t === "highlighter" ? "highlighter" : "pen",
					color:
						typeof item.c === "string" && /^#[0-9a-fA-F]{6}$/.test(item.c)
							? item.c
							: "#ff3b30",
					width:
						typeof item.w === "number" && item.w > 0
							? Math.min(item.w, 1)
							: 0.005,
					points: points.length % 2 === 0 ? points : points.slice(0, -1),
				} satisfies FreehandStroke,
			];
		});
	} catch {
		strokes = [];
	}
	if (parsedCache.size > 200) parsedCache.clear();
	parsedCache.set(value, strokes);
	return strokes;
}

/** The square (canvas px) that a full-canvas drawing clip covers. */
export function drawingSquare({
	canvasWidth,
	canvasHeight,
}: {
	canvasWidth: number;
	canvasHeight: number;
}): { left: number; top: number; side: number } {
	const side = Math.max(canvasWidth, canvasHeight);
	return {
		left: (canvasWidth - side) / 2,
		top: (canvasHeight - side) / 2,
		side,
	};
}

/** Transform that makes the drawing square cover the canvas exactly. */
export function drawingTransform({
	canvasWidth,
	canvasHeight,
}: {
	canvasWidth: number;
	canvasHeight: number;
}) {
	const scale =
		Math.max(canvasWidth, canvasHeight) / Math.min(canvasWidth, canvasHeight);
	return { scaleX: scale, scaleY: scale, position: { x: 0, y: 0 }, rotate: 0 };
}

/** Whether new strokes in canvas px can be appended without conversion. */
export function isFullCanvasTransform({
	transform,
	canvasWidth,
	canvasHeight,
}: {
	transform: {
		scaleX: number;
		scaleY: number;
		position: { x: number; y: number };
		rotate: number;
	};
	canvasWidth: number;
	canvasHeight: number;
}): boolean {
	const expected = drawingTransform({ canvasWidth, canvasHeight });
	const close = (a: number, b: number) => Math.abs(a - b) < 1e-3;
	return (
		close(transform.scaleX, expected.scaleX) &&
		close(transform.scaleY, expected.scaleY) &&
		close(transform.position.x, 0) &&
		close(transform.position.y, 0) &&
		close(transform.rotate % 360, 0)
	);
}

/**
 * Turn a pointer path in canvas px into a stroke. Points closer than half a
 * canvas pixel to the previous one are dropped.
 */
export function strokeFromCanvasPoints({
	points,
	tool,
	color,
	widthPx,
	canvasWidth,
	canvasHeight,
}: {
	points: Array<{ x: number; y: number }>;
	tool: FreehandTool;
	color: string;
	widthPx: number;
	canvasWidth: number;
	canvasHeight: number;
}): FreehandStroke | null {
	if (points.length === 0) return null;
	const square = drawingSquare({ canvasWidth, canvasHeight });
	const flat: number[] = [];
	let last: { x: number; y: number } | null = null;
	for (const point of points) {
		if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.5) continue;
		flat.push(
			(point.x - square.left) / square.side,
			(point.y - square.top) / square.side,
		);
		last = point;
	}
	return { tool, color, width: widthPx / square.side, points: flat };
}

/** Bounding box of all strokes (fractions), padded by half the line width. */
export function strokesBounds({
	strokes,
}: {
	strokes: FreehandStroke[];
}): { left: number; top: number; width: number; height: number } | null {
	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const stroke of strokes) {
		const pad = stroke.width / 2;
		for (let index = 0; index + 1 < stroke.points.length; index += 2) {
			minX = Math.min(minX, stroke.points[index] - pad);
			maxX = Math.max(maxX, stroke.points[index] + pad);
			minY = Math.min(minY, stroke.points[index + 1] - pad);
			maxY = Math.max(maxY, stroke.points[index + 1] + pad);
		}
	}
	if (!Number.isFinite(minX)) return null;
	return { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
}

function distanceToSegment(
	px: number,
	py: number,
	ax: number,
	ay: number,
	bx: number,
	by: number,
): number {
	const dx = bx - ax;
	const dy = by - ay;
	const lengthSquared = dx * dx + dy * dy;
	const t =
		lengthSquared === 0
			? 0
			: Math.max(
					0,
					Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared),
				);
	return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Remove whole strokes touched by an eraser path (fractions of the square).
 * Returns the kept strokes and how many were removed.
 */
export function eraseStrokes({
	strokes,
	eraser,
	radius,
}: {
	strokes: FreehandStroke[];
	eraser: number[];
	radius: number;
}): { kept: FreehandStroke[]; removed: number } {
	const kept = strokes.filter((stroke) => {
		const reach = radius + stroke.width / 2;
		for (let e = 0; e + 1 < eraser.length; e += 2) {
			const ex = eraser[e];
			const ey = eraser[e + 1];
			const p = stroke.points;
			if (p.length === 2) {
				if (Math.hypot(ex - p[0], ey - p[1]) <= reach) return false;
				continue;
			}
			for (let i = 0; i + 3 < p.length; i += 2) {
				if (
					distanceToSegment(ex, ey, p[i], p[i + 1], p[i + 2], p[i + 3]) <= reach
				)
					return false;
			}
		}
		return true;
	});
	return { kept, removed: strokes.length - kept.length };
}

/** Draw strokes into a square context of `size` px. */
export function drawStrokes({
	ctx,
	strokes,
	size,
}: {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	strokes: FreehandStroke[];
	size: number;
}): void {
	for (const stroke of strokes) {
		const p = stroke.points;
		const lineWidth = Math.max(0.5, stroke.width * size);
		ctx.save();
		ctx.globalAlpha = stroke.tool === "highlighter" ? HIGHLIGHTER_ALPHA : 1;
		ctx.strokeStyle = stroke.color;
		ctx.fillStyle = stroke.color;
		ctx.lineWidth = lineWidth;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		if (p.length === 2) {
			ctx.beginPath();
			ctx.arc(p[0] * size, p[1] * size, lineWidth / 2, 0, Math.PI * 2);
			ctx.fill();
			ctx.restore();
			continue;
		}
		// Smooth through the midpoints of consecutive samples.
		ctx.beginPath();
		ctx.moveTo(p[0] * size, p[1] * size);
		for (let i = 2; i + 3 < p.length; i += 2) {
			const mx = ((p[i] + p[i + 2]) / 2) * size;
			const my = ((p[i + 1] + p[i + 3]) / 2) * size;
			ctx.quadraticCurveTo(p[i] * size, p[i + 1] * size, mx, my);
		}
		ctx.lineTo(p[p.length - 2] * size, p[p.length - 1] * size);
		ctx.stroke();
		ctx.restore();
	}
}
