import type { FramePixels } from "@/services/vision/service";

/** Four spatial cells × three channels × eight softly weighted colour bins. */
export function sceneSignature({
	width,
	height,
	rgba,
}: FramePixels): Float32Array {
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width < 1 ||
		height < 1 ||
		rgba.length !== width * height * 4
	)
		throw new Error("Invalid frame pixels");
	const histogram = new Float32Array(96);
	for (let y = 0; y < 18; y++)
		for (let x = 0; x < 32; x++) {
			const pixel =
				(Math.floor((y * height) / 18) * width + Math.floor((x * width) / 32)) *
				4;
			const cell = (y >= 9 ? 2 : 0) + (x >= 16 ? 1 : 0);
			for (let channel = 0; channel < 3; channel++) {
				const value = (rgba[pixel + channel] / 255) * 7;
				const low = Math.floor(value);
				const fraction = value - low;
				const base = cell * 24 + channel * 8;
				histogram[base + low] += (1 - fraction) / (32 * 18 * 3);
				histogram[base + Math.min(7, low + 1)] += fraction / (32 * 18 * 3);
			}
		}
	return histogram;
}

export function sceneDifference({
	previous,
	current,
}: {
	previous: Float32Array;
	current: Float32Array;
}): number {
	if (previous.length !== 96 || current.length !== 96)
		throw new Error("Invalid scene signature");
	let distance = 0;
	for (let index = 0; index < previous.length; index++)
		distance += Math.abs(previous[index] - current[index]);
	return Math.min(1, distance / 2);
}

export function sceneRanges({
	samples,
	duration,
	threshold,
	minScene,
}: {
	samples: Array<{ time: number; score: number }>;
	duration: number;
	threshold: number;
	minScene: number;
}): Array<{
	start: number;
	end: number;
	score: number;
	representative: number;
}> {
	if (
		!Number.isFinite(duration) ||
		duration <= 0 ||
		!Number.isFinite(threshold) ||
		threshold <= 0 ||
		threshold > 1 ||
		!Number.isFinite(minScene) ||
		minScene <= 0
	)
		throw new Error("Invalid scene settings");
	const starts = [{ time: 0, score: 0 }];
	for (const sample of samples) {
		if (!Number.isFinite(sample.time) || !Number.isFinite(sample.score))
			throw new Error("Invalid scene samples");
		if (
			sample.score >= threshold &&
			sample.time - starts[starts.length - 1].time >= minScene &&
			duration - sample.time >= minScene
		)
			starts.push(sample);
	}
	return starts.map((start, index) => {
		const end = starts[index + 1]?.time ?? duration;
		return {
			start: start.time,
			end,
			score: start.score,
			representative: (start.time + end) / 2,
		};
	});
}
