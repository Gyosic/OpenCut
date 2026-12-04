/** 20 ms RMS frames of the recognised audio. */
export const ACTIVITY_FRAME_SECONDS = 0.02;

export type SpeechActivity = {
	/** RMS per ACTIVITY_FRAME_SECONDS frame. */
	rms: Float32Array;
	/** Frames at or above this are sound. 0 when the audio is silent. */
	threshold: number;
};

/**
 * Where there is sound: 20 ms RMS against a level 30 dB under the loud
 * parts (95th percentile), never below about -50 dBFS.
 */
export function speechActivity({
	samples,
	sampleRate,
}: {
	samples: Float32Array;
	sampleRate: number;
}): SpeechActivity {
	const frame = Math.max(1, Math.round(sampleRate * ACTIVITY_FRAME_SECONDS));
	const frames = Math.floor(samples.length / frame);
	const rms = new Float32Array(frames);
	for (let f = 0; f < frames; f++) {
		let sum = 0;
		for (let i = f * frame; i < (f + 1) * frame; i++) sum += samples[i] ** 2;
		rms[f] = Math.sqrt(sum / frame);
	}
	if (frames === 0) return { rms, threshold: 0 };
	const sorted = Array.from(rms).sort((a, b) => a - b);
	const loud = sorted[Math.floor((sorted.length - 1) * 0.95)];
	const threshold = Math.max(0.003, loud * 0.03);
	return { rms, threshold: loud <= threshold ? 0 : threshold };
}

/** Longest a recognition piece may be (Whisper sees 30 s at a time). */
export const MAX_PIECE_SECONDS = 28;

/**
 * Splits audio into pieces of at most `maxSeconds` (in seconds), cutting in
 * the middle of the longest pause inside the second half of each piece, or
 * at its latest quietest moment when there is no pause. Each piece is recognised
 * on its own: Whisper's 30 s chunk-and-stride merge dropped whole sentences
 * at chunk boundaries with the Medium and Large models (K-031, D-049).
 * Pieces without any sound are left out (Whisper invents text for silence).
 */
export function splitAudioAtPauses({
	samples,
	sampleRate,
	maxSeconds = MAX_PIECE_SECONDS,
}: {
	samples: Float32Array;
	sampleRate: number;
	maxSeconds?: number;
}): Array<{ start: number; end: number }> {
	const duration = samples.length / sampleRate;
	const { rms, threshold } = speechActivity({ samples, sampleRate });
	if (threshold === 0) return [];
	const frames = rms.length;
	const maxFrames = Math.max(
		2,
		Math.floor(maxSeconds / ACTIVITY_FRAME_SECONDS),
	);
	const cuts: number[] = [0];
	let from = 0;
	while (frames - from > maxFrames) {
		const windowStart = from + Math.floor(maxFrames / 2);
		const windowEnd = from + maxFrames;
		let bestStart = -1;
		let bestLength = 0;
		let runStart = -1;
		for (let f = windowStart; f <= windowEnd; f++) {
			const silent = f < windowEnd && rms[f] < threshold;
			if (silent && runStart < 0) runStart = f;
			if (!silent && runStart >= 0) {
				if (f - runStart > bestLength) {
					bestLength = f - runStart;
					bestStart = runStart;
				}
				runStart = -1;
			}
		}
		let cut: number;
		if (bestLength > 0) cut = bestStart + Math.floor(bestLength / 2);
		else {
			cut = windowStart;
			for (let f = windowStart; f < windowEnd; f++)
				if (rms[f] <= rms[cut]) cut = f;
		}
		cuts.push(cut);
		from = cut;
	}
	const pieces: Array<{ start: number; end: number }> = [];
	for (let i = 0; i < cuts.length; i++) {
		const first = cuts[i];
		const last = i + 1 < cuts.length ? cuts[i + 1] : frames;
		let sound = false;
		for (let f = first; f < last && !sound; f++) sound = rms[f] >= threshold;
		if (!sound) continue;
		pieces.push({
			start: first * ACTIVITY_FRAME_SECONDS,
			end: i + 1 < cuts.length ? last * ACTIVITY_FRAME_SECONDS : duration,
		});
	}
	return pieces;
}
