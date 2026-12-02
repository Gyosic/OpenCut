import type { Box, FrameDetections, Track } from "./types";
import { iou } from "./yunet";

const center = (box: Box) => ({
	x: box.x + box.width / 2,
	y: box.y + box.height / 2,
});

/**
 * Link detections across sampled frames into tracks (T4.8): greedy
 * best-match per frame on IoU, falling back to centre distance for fast
 * movement; a track survives up to `maxGap` seconds unseen. Tracks seen in
 * fewer than `minSamples` frames are dropped as noise. Sorted by how long
 * they are visible, longest first; ids are 1-based in that order.
 */
export function buildTracks({
	frames,
	maxGap = 1,
	minSamples = 2,
	minIou = 0.15,
}: {
	frames: FrameDetections[];
	maxGap?: number;
	minSamples?: number;
	minIou?: number;
}): Track[] {
	type Open = { label: string; scores: number[]; samples: Track["samples"] };
	const all: Open[] = [];
	const active: Open[] = [];
	for (const frame of [...frames].sort((a, b) => a.time - b.time)) {
		for (let index = active.length - 1; index >= 0; index--) {
			const last = active[index].samples[active[index].samples.length - 1];
			if (frame.time - last.time > maxGap) active.splice(index, 1);
		}
		const candidates: Array<{ track: Open; detection: number; cost: number }> =
			[];
		frame.detections.forEach((detection, detectionIndex) => {
			for (const track of active) {
				if (track.label !== detection.label) continue;
				const last = track.samples[track.samples.length - 1];
				const overlap = iou(last, detection);
				const a = center(last);
				const b = center(detection);
				const distance = Math.hypot(a.x - b.x, a.y - b.y);
				const reach = Math.max(
					last.width,
					last.height,
					detection.width,
					detection.height,
				);
				if (overlap >= minIou || distance <= reach)
					candidates.push({
						track,
						detection: detectionIndex,
						cost: overlap >= minIou ? 1 - overlap : 1 + distance / reach,
					});
			}
		});
		const usedTracks = new Set<Open>();
		const usedDetections = new Set<number>();
		for (const candidate of candidates.sort((a, b) => a.cost - b.cost)) {
			if (
				usedTracks.has(candidate.track) ||
				usedDetections.has(candidate.detection)
			)
				continue;
			usedTracks.add(candidate.track);
			usedDetections.add(candidate.detection);
			const detection = frame.detections[candidate.detection];
			candidate.track.scores.push(detection.score);
			candidate.track.samples.push({
				time: frame.time,
				x: detection.x,
				y: detection.y,
				width: detection.width,
				height: detection.height,
			});
		}
		frame.detections.forEach((detection, index) => {
			if (usedDetections.has(index)) return;
			const track: Open = {
				label: detection.label,
				scores: [detection.score],
				samples: [
					{
						time: frame.time,
						x: detection.x,
						y: detection.y,
						width: detection.width,
						height: detection.height,
					},
				],
			};
			all.push(track);
			active.push(track);
		});
	}
	return all
		.filter((track) => track.samples.length >= minSamples)
		.map((track) => ({
			label: track.label,
			score:
				track.scores.reduce((sum, value) => sum + value, 0) /
				track.scores.length,
			samples: track.samples,
			span:
				track.samples[track.samples.length - 1].time - track.samples[0].time,
		}))
		.sort((a, b) => b.span - a.span || b.score - a.score)
		.map(({ span: _span, ...track }, index) => ({ id: index + 1, ...track }));
}
