import type { ParamDefinition } from "@/params";
import { DEFAULT_GRAPHIC_SOURCE_SIZE, type GraphicDefinition } from "../types";

/**
 * Annotation arrow / line (T4.1, D-028). Drawn left → right across the square
 * source; length and direction come from the element's scale and rotation.
 * `bend` curves it (a quadratic through the box centre line), `heads` picks
 * arrowheads, so the same definition covers lines, arrows and curved arrows.
 */
const ARROW_PARAMS: ParamDefinition[] = [
	{ key: "color", label: "Color", type: "color", default: "#ff3b30" },
	{
		key: "thickness",
		label: "Thickness",
		type: "number",
		default: 24,
		min: 2,
		max: 80,
		step: 1,
		shortLabel: "T",
	},
	{
		key: "heads",
		label: "Heads",
		type: "select",
		default: "end",
		options: [
			{ value: "end", label: "End" },
			{ value: "both", label: "Both" },
			{ value: "none", label: "None (line)" },
		],
	},
	{
		key: "headSize",
		label: "Head size",
		type: "number",
		default: 3,
		min: 1.5,
		max: 6,
		step: 0.1,
		shortLabel: "H",
	},
	{
		key: "bend",
		label: "Bend",
		type: "number",
		default: 0,
		min: -100,
		max: 100,
		step: 1,
		shortLabel: "B",
	},
	{ key: "dashed", label: "Dashed", type: "boolean", default: false },
];

const clampNumber = (
	value: unknown,
	min: number,
	max: number,
	fallback: number,
) => {
	const number = Number(value);
	return Number.isFinite(number)
		? Math.min(max, Math.max(min, number))
		: fallback;
};

export const arrowGraphicDefinition: GraphicDefinition = {
	id: "arrow",
	name: "Arrow",
	keywords: ["arrow", "line", "pointer", "curve", "화살표", "선"],
	params: ARROW_PARAMS,
	render({ ctx, params, width, height }) {
		const color = String(params.color ?? "#ff3b30");
		// Params are in units of the 512 px source; thumbnails render smaller.
		const unit = Math.min(width, height) / DEFAULT_GRAPHIC_SOURCE_SIZE;
		const thickness = clampNumber(params.thickness, 2, 80, 24) * unit;
		const heads = String(params.heads ?? "end");
		const headLength = thickness * clampNumber(params.headSize, 1.5, 6, 3);
		const bend = clampNumber(params.bend, -100, 100, 0) / 100;
		const margin = thickness / 2 + 2 * unit;
		const centerY = height / 2;
		const start = { x: margin, y: centerY };
		const end = { x: width - margin, y: centerY };
		// The control point moves up to 80% of half the box height off-axis.
		const control = {
			x: width / 2,
			y: centerY - bend * (height / 2 - margin) * 1.6,
		};
		const hasStart = heads === "both";
		const hasEnd = heads === "end" || heads === "both";

		ctx.clearRect(0, 0, width, height);
		ctx.strokeStyle = color;
		ctx.fillStyle = color;
		ctx.lineWidth = thickness;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";

		// Stop the shaft inside each head so its round cap does not poke out.
		const pointAt = (t: number) => ({
			x: (1 - t) ** 2 * start.x + 2 * (1 - t) * t * control.x + t ** 2 * end.x,
			y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * control.y + t ** 2 * end.y,
		});
		const tangentAt = (t: number) => {
			const x =
				2 * (1 - t) * (control.x - start.x) + 2 * t * (end.x - control.x);
			const y =
				2 * (1 - t) * (control.y - start.y) + 2 * t * (end.y - control.y);
			const length = Math.hypot(x, y) || 1;
			return { x: x / length, y: y / length };
		};
		const approxLength = Math.hypot(end.x - start.x, end.y - start.y);
		const headT = Math.min(0.45, (headLength * 0.8) / approxLength);
		const shaftFrom = hasStart ? headT : 0;
		const shaftTo = hasEnd ? 1 - headT : 1;

		ctx.setLineDash(
			params.dashed === true ? [thickness * 2, thickness * 1.5] : [],
		);
		ctx.beginPath();
		const steps = 48;
		for (let index = 0; index <= steps; index++) {
			const point = pointAt(
				shaftFrom + ((shaftTo - shaftFrom) * index) / steps,
			);
			if (index === 0) ctx.moveTo(point.x, point.y);
			else ctx.lineTo(point.x, point.y);
		}
		ctx.stroke();
		ctx.setLineDash([]);

		const drawHead = (
			tip: { x: number; y: number },
			direction: { x: number; y: number },
		) => {
			const half = headLength * 0.55;
			const baseX = tip.x - direction.x * headLength;
			const baseY = tip.y - direction.y * headLength;
			ctx.beginPath();
			ctx.moveTo(tip.x, tip.y);
			ctx.lineTo(baseX - direction.y * half, baseY + direction.x * half);
			ctx.lineTo(baseX + direction.y * half, baseY - direction.x * half);
			ctx.closePath();
			ctx.fill();
		};
		if (hasEnd) drawHead(end, tangentAt(1));
		if (hasStart) {
			const direction = tangentAt(0);
			drawHead(start, { x: -direction.x, y: -direction.y });
		}
	},
};
