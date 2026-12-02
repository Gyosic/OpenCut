import type { Detection } from "./types";

/**
 * OpenCV YuNet face detector (2023mar, MIT licence; D-035). Pure pre- and
 * post-processing so it runs the same with onnxruntime-web in the browser
 * and onnxruntime-node in checks. Decoding follows OpenCV's
 * FaceDetectorYN: anchor-free grid per stride, score = sqrt(cls * obj).
 */

export const YUNET_MODEL = {
	repo: "opencv/face_detection_yunet",
	file: "face_detection_yunet_2023mar.onnx",
	sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
	bytes: 232589,
} as const;

const STRIDES = [8, 16, 32] as const;

/** The 2023mar model has a fixed 640 × 640 input. */
export const YUNET_INPUT = 640;

/** Scale so the long side fits the input; the rest is zero padding. */
export function yunetInputSize({
	width,
	height,
}: {
	width: number;
	height: number;
}): {
	scaledWidth: number;
	scaledHeight: number;
	inputWidth: number;
	inputHeight: number;
} {
	const scale = YUNET_INPUT / Math.max(width, height);
	return {
		scaledWidth: Math.max(1, Math.min(YUNET_INPUT, Math.round(width * scale))),
		scaledHeight: Math.max(
			1,
			Math.min(YUNET_INPUT, Math.round(height * scale)),
		),
		inputWidth: YUNET_INPUT,
		inputHeight: YUNET_INPUT,
	};
}

/**
 * RGBA pixels (already scaled to scaledWidth × scaledHeight) → NCHW float
 * BGR 0–255 tensor data of inputWidth × inputHeight, zero padded.
 */
export function yunetTensor({
	rgba,
	scaledWidth,
	scaledHeight,
	inputWidth,
	inputHeight,
}: {
	rgba: Uint8ClampedArray | Uint8Array;
	scaledWidth: number;
	scaledHeight: number;
	inputWidth: number;
	inputHeight: number;
}): Float32Array {
	const plane = inputWidth * inputHeight;
	const data = new Float32Array(3 * plane);
	for (let y = 0; y < scaledHeight; y++) {
		for (let x = 0; x < scaledWidth; x++) {
			const source = (y * scaledWidth + x) * 4;
			const target = y * inputWidth + x;
			data[target] = rgba[source + 2];
			data[plane + target] = rgba[source + 1];
			data[2 * plane + target] = rgba[source];
		}
	}
	return data;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Model outputs (cls_8 … bbox_32) → face boxes as fractions of the frame. */
export function decodeYunet({
	outputs,
	inputWidth,
	inputHeight,
	scaledWidth,
	scaledHeight,
	scoreThreshold = 0.6,
}: {
	outputs: Record<string, Float32Array>;
	inputWidth: number;
	inputHeight: number;
	scaledWidth: number;
	scaledHeight: number;
	scoreThreshold?: number;
}): Detection[] {
	const detections: Detection[] = [];
	for (const stride of STRIDES) {
		const cls = outputs[`cls_${stride}`];
		const obj = outputs[`obj_${stride}`];
		const bbox = outputs[`bbox_${stride}`];
		if (!cls || !obj || !bbox)
			throw new Error(`YuNet output for stride ${stride} is missing`);
		const cols = inputWidth / stride;
		const rows = inputHeight / stride;
		for (let row = 0; row < rows; row++) {
			for (let col = 0; col < cols; col++) {
				const index = row * cols + col;
				const score = Math.sqrt(clamp01(cls[index]) * clamp01(obj[index]));
				if (score < scoreThreshold) continue;
				const cx = (col + bbox[index * 4]) * stride;
				const cy = (row + bbox[index * 4 + 1]) * stride;
				const w = Math.exp(bbox[index * 4 + 2]) * stride;
				const h = Math.exp(bbox[index * 4 + 3]) * stride;
				const left = Math.max(0, cx - w / 2);
				const top = Math.max(0, cy - h / 2);
				const right = Math.min(scaledWidth, cx + w / 2);
				const bottom = Math.min(scaledHeight, cy + h / 2);
				if (right <= left || bottom <= top) continue;
				detections.push({
					label: "face",
					score,
					x: left / scaledWidth,
					y: top / scaledHeight,
					width: (right - left) / scaledWidth,
					height: (bottom - top) / scaledHeight,
				});
			}
		}
	}
	return nonMaxSuppression({ detections, iouThreshold: 0.3 });
}

export function iou(
	a: { x: number; y: number; width: number; height: number },
	b: typeof a,
): number {
	const left = Math.max(a.x, b.x);
	const top = Math.max(a.y, b.y);
	const right = Math.min(a.x + a.width, b.x + b.width);
	const bottom = Math.min(a.y + a.height, b.y + b.height);
	const overlap = Math.max(0, right - left) * Math.max(0, bottom - top);
	const union = a.width * a.height + b.width * b.height - overlap;
	return union > 0 ? overlap / union : 0;
}

export function nonMaxSuppression({
	detections,
	iouThreshold,
}: {
	detections: Detection[];
	iouThreshold: number;
}): Detection[] {
	const kept: Detection[] = [];
	for (const detection of [...detections].sort((a, b) => b.score - a.score))
		if (
			kept.every(
				(other) =>
					other.label !== detection.label ||
					iou(other, detection) <= iouThreshold,
			)
		)
			kept.push(detection);
	return kept;
}
