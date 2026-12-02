import type { ParamDefinition } from "@/params";
import { DEFAULT_GRAPHIC_SOURCE_SIZE, type GraphicDefinition } from "../types";

/**
 * Speech / thought bubble (T4.1, D-028). The body fills the upper part of
 * the square source and the tail points from the body edge to a corner or
 * side. Put a text clip on top for the words; scale X/Y set the proportions.
 */
const BUBBLE_PARAMS: ParamDefinition[] = [
	{
		key: "style",
		label: "Style",
		type: "select",
		default: "rounded",
		options: [
			{ value: "rounded", label: "Rounded" },
			{ value: "oval", label: "Oval" },
			{ value: "thought", label: "Thought" },
		],
	},
	{
		key: "tail",
		label: "Tail",
		type: "select",
		default: "bottom-left",
		options: [
			{ value: "bottom-left", label: "Bottom left" },
			{ value: "bottom-center", label: "Bottom center" },
			{ value: "bottom-right", label: "Bottom right" },
			{ value: "top-left", label: "Top left" },
			{ value: "top-right", label: "Top right" },
			{ value: "none", label: "None" },
		],
	},
	{ key: "fill", label: "Fill", type: "color", default: "#ffffff" },
	{
		key: "stroke",
		label: "Color",
		type: "color",
		default: "#111111",
		group: "stroke",
	},
	{
		key: "strokeWidth",
		label: "Width",
		type: "number",
		default: 8,
		min: 0,
		max: 40,
		step: 1,
		shortLabel: "W",
		group: "stroke",
	},
];

type Point = { x: number; y: number };

function tailGeometry({
	tail,
	body,
	reach,
}: {
	tail: string;
	body: { left: number; top: number; right: number; bottom: number };
	/** How far the tip goes past the body edge (inside the reserved room). */
	reach: number;
}): { base: [Point, Point]; tip: Point } | null {
	const width = body.right - body.left;
	const height = body.bottom - body.top;
	const baseHalf = Math.min(width, height) * 0.09;
	const top = tail.startsWith("top");
	const edgeY = top ? body.top + height * 0.12 : body.bottom - height * 0.12;
	const anchorX = tail.endsWith("left")
		? body.left + width * 0.28
		: tail.endsWith("right")
			? body.right - width * 0.28
			: body.left + width / 2;
	if (tail === "none") return null;
	const tipX = tail.endsWith("left")
		? anchorX - width * 0.14
		: tail.endsWith("right")
			? anchorX + width * 0.14
			: anchorX;
	return {
		base: [
			{ x: anchorX - baseHalf, y: edgeY },
			{ x: anchorX + baseHalf, y: edgeY },
		],
		tip: { x: tipX, y: top ? body.top - reach : body.bottom + reach },
	};
}

export const speechBubbleGraphicDefinition: GraphicDefinition = {
	id: "speech-bubble",
	name: "Speech bubble",
	keywords: ["speech", "bubble", "balloon", "callout", "thought", "말풍선"],
	params: BUBBLE_PARAMS,
	render({ ctx, params, width, height }) {
		const style = String(params.style ?? "rounded");
		const tail = String(params.tail ?? "bottom-left");
		const fill = String(params.fill ?? "#ffffff");
		const stroke = String(params.stroke ?? "#111111");
		// Params are in units of the 512 px source; thumbnails render smaller.
		const unit = Math.min(width, height) / DEFAULT_GRAPHIC_SOURCE_SIZE;
		const strokeWidth =
			Math.max(0, Math.min(40, Number(params.strokeWidth ?? 8) || 0)) * unit;
		const margin = strokeWidth + 2 * unit;
		ctx.clearRect(0, 0, width, height);
		if (width < 4 || height < 4) return;
		const tailRoom = tail === "none" ? 0 : height * 0.2;
		const body = {
			left: margin,
			right: width - margin,
			top: margin + (tail.startsWith("top") ? tailRoom : 0),
			bottom: height - margin - (tail.startsWith("bottom") ? tailRoom : 0),
		};
		const bodyWidth = Math.max(1, body.right - body.left);
		const bodyHeight = Math.max(1, body.bottom - body.top);
		const centerX = body.left + bodyWidth / 2;
		const centerY = body.top + bodyHeight / 2;

		const path = new Path2D();
		if (style === "oval" || style === "thought") {
			path.ellipse(
				centerX,
				centerY,
				bodyWidth / 2,
				bodyHeight / 2,
				0,
				0,
				Math.PI * 2,
			);
		} else {
			path.roundRect(
				body.left,
				body.top,
				bodyWidth,
				bodyHeight,
				Math.min(bodyWidth, bodyHeight) * 0.22,
			);
		}

		const geometry = tailGeometry({
			tail,
			body,
			reach: Math.max(0, tailRoom - margin),
		});
		const shapes: Path2D[] = [];
		if (geometry && style !== "thought") {
			const tailPath = new Path2D();
			tailPath.moveTo(geometry.base[0].x, geometry.base[0].y);
			tailPath.lineTo(geometry.tip.x, geometry.tip.y);
			tailPath.lineTo(geometry.base[1].x, geometry.base[1].y);
			tailPath.closePath();
			path.addPath(tailPath);
		} else if (geometry) {
			// Thought bubbles trail off in shrinking circles instead of a tail.
			const from = {
				x: (geometry.base[0].x + geometry.base[1].x) / 2,
				y: geometry.base[0].y,
			};
			for (const [index, ratio] of [0.45, 0.75, 1].entries()) {
				const circle = new Path2D();
				const radius = Math.min(bodyWidth, bodyHeight) * (0.075 - index * 0.02);
				circle.arc(
					from.x + (geometry.tip.x - from.x) * ratio,
					from.y + (geometry.tip.y - from.y) * ratio,
					Math.max(3, radius),
					0,
					Math.PI * 2,
				);
				shapes.push(circle);
			}
		}

		// Stroke everything at double width, then fill on top: only the outer
		// half of each outline stays visible, so body and tail read as one shape.
		const all = [path, ...shapes];
		if (strokeWidth > 0) {
			ctx.strokeStyle = stroke;
			ctx.lineWidth = strokeWidth * 2;
			ctx.lineJoin = "round";
			for (const shape of all) ctx.stroke(shape);
		}
		ctx.fillStyle = fill;
		for (const shape of all) ctx.fill(shape, "nonzero");
	},
};
