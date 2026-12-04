/**
 * Integrated loudness (ITU-R BS.1770-4 / EBU R128) and sample peak, measured
 * locally for loudness normalization (T3.7, D-027).
 *
 * K-weighting is the standard two-stage filter (high shelf + high pass). Its
 * coefficients are derived for any sample rate with the RBJ biquad formulas
 * and pyloudnorm's parameters (shelf +4 dB/1500 Hz/Q 1/√2, high pass
 * 38 Hz/Q 0.5), so 44.1/48 kHz and others all work.
 * Channels are weighted 1.0 (mono/stereo); surround weights are not applied.
 */

export interface LoudnessMeasurement {
	/** Integrated loudness in LUFS, or null when nothing passes the gates. */
	integratedLufs: number | null;
	/** Highest absolute sample value in dBFS (-Infinity for silence). */
	samplePeakDb: number;
	durationSeconds: number;
}

interface Biquad {
	b0: number;
	b1: number;
	b2: number;
	a1: number;
	a2: number;
}

const BLOCK_SECONDS = 0.4;
const STEP_SECONDS = 0.1;
const ABSOLUTE_GATE_LUFS = -70;
const RELATIVE_GATE_LU = -10;

function highShelf({ sampleRate }: { sampleRate: number }): Biquad {
	const gainDb = 4;
	const q = Math.SQRT1_2;
	const frequency = 1500;
	const a = 10 ** (gainDb / 40);
	const w0 = (2 * Math.PI * frequency) / sampleRate;
	const alpha = Math.sin(w0) / (2 * q);
	const cos = Math.cos(w0);
	const sqrtA2Alpha = 2 * Math.sqrt(a) * alpha;
	const a0 = a + 1 - (a - 1) * cos + sqrtA2Alpha;
	return {
		b0: (a * (a + 1 + (a - 1) * cos + sqrtA2Alpha)) / a0,
		b1: (-2 * a * (a - 1 + (a + 1) * cos)) / a0,
		b2: (a * (a + 1 + (a - 1) * cos - sqrtA2Alpha)) / a0,
		a1: (2 * (a - 1 - (a + 1) * cos)) / a0,
		a2: (a + 1 - (a - 1) * cos - sqrtA2Alpha) / a0,
	};
}

function highPass({ sampleRate }: { sampleRate: number }): Biquad {
	const q = 0.5;
	const frequency = 38;
	const w0 = (2 * Math.PI * frequency) / sampleRate;
	const alpha = Math.sin(w0) / (2 * q);
	const cos = Math.cos(w0);
	const a0 = 1 + alpha;
	return {
		b0: (1 + cos) / 2 / a0,
		b1: -(1 + cos) / a0,
		b2: (1 + cos) / 2 / a0,
		a1: (-2 * cos) / a0,
		a2: (1 - alpha) / a0,
	};
}

function applyBiquad({
	samples,
	filter,
}: {
	samples: Float32Array;
	filter: Biquad;
}): Float32Array {
	const out = new Float32Array(samples.length);
	let x1 = 0;
	let x2 = 0;
	let y1 = 0;
	let y2 = 0;
	const { b0, b1, b2, a1, a2 } = filter;
	for (let i = 0; i < samples.length; i++) {
		const x = samples[i];
		const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
		out[i] = y;
		x2 = x1;
		x1 = x;
		y2 = y1;
		y1 = y;
	}
	return out;
}

function toLufs({ power }: { power: number }): number {
	return -0.691 + 10 * Math.log10(power);
}

export function measureLoudness({
	channels,
	sampleRate,
}: {
	channels: Float32Array[];
	sampleRate: number;
}): LoudnessMeasurement {
	const length = channels[0]?.length ?? 0;
	let peak = 0;
	for (const channel of channels) {
		for (let i = 0; i < channel.length; i++) {
			const value = Math.abs(channel[i]);
			if (value > peak) peak = value;
		}
	}
	const result = {
		samplePeakDb: peak > 0 ? 20 * Math.log10(peak) : Number.NEGATIVE_INFINITY,
		durationSeconds: sampleRate > 0 ? length / sampleRate : 0,
	};

	const blockSize = Math.round(BLOCK_SECONDS * sampleRate);
	const step = Math.round(STEP_SECONDS * sampleRate);
	if (channels.length === 0 || blockSize <= 0 || length < blockSize) {
		return { ...result, integratedLufs: null };
	}

	const shelf = highShelf({ sampleRate });
	const pass = highPass({ sampleRate });
	// Running sums of squared K-weighted samples, so each block is O(1).
	const squaredPrefix = channels.map((channel) => {
		const weighted = applyBiquad({
			samples: applyBiquad({ samples: channel, filter: shelf }),
			filter: pass,
		});
		const prefix = new Float64Array(length + 1);
		for (let i = 0; i < length; i++) {
			prefix[i + 1] = prefix[i] + weighted[i] * weighted[i];
		}
		return prefix;
	});

	const blockPowers: number[] = [];
	for (let start = 0; start + blockSize <= length; start += step) {
		let power = 0;
		for (const prefix of squaredPrefix) {
			power += (prefix[start + blockSize] - prefix[start]) / blockSize;
		}
		blockPowers.push(power);
	}

	const aboveAbsolute = blockPowers.filter(
		(power) => power > 0 && toLufs({ power }) > ABSOLUTE_GATE_LUFS,
	);
	if (aboveAbsolute.length === 0) return { ...result, integratedLufs: null };
	const relativeGate =
		toLufs({
			power:
				aboveAbsolute.reduce((sum, power) => sum + power, 0) /
				aboveAbsolute.length,
		}) + RELATIVE_GATE_LU;
	const gated = aboveAbsolute.filter(
		(power) => toLufs({ power }) > relativeGate,
	);
	if (gated.length === 0) return { ...result, integratedLufs: null };
	return {
		...result,
		integratedLufs: toLufs({
			power: gated.reduce((sum, power) => sum + power, 0) / gated.length,
		}),
	};
}

export const LOUDNESS_TARGETS = [-14, -16, -23] as const;
export const DEFAULT_LOUDNESS_TARGET = -16;
export const DEFAULT_PEAK_CEILING_DB = -1;

/**
 * Clip volume (dB) that brings a measured clip to the target loudness without
 * its sample peak passing the ceiling. Returns the limit that applied.
 */
export function normalizationGain({
	measurement,
	targetLufs,
	peakCeilingDb = DEFAULT_PEAK_CEILING_DB,
	minDb,
	maxDb,
}: {
	measurement: LoudnessMeasurement;
	targetLufs: number;
	peakCeilingDb?: number;
	minDb: number;
	maxDb: number;
}): { volumeDb: number; limitedBy: "peak" | "range" | null } | null {
	if (measurement.integratedLufs === null) return null;
	const wanted = targetLufs - measurement.integratedLufs;
	const peakRoom = peakCeilingDb - measurement.samplePeakDb;
	let volumeDb = wanted;
	let limitedBy: "peak" | "range" | null = null;
	if (volumeDb > peakRoom) {
		volumeDb = peakRoom;
		limitedBy = "peak";
	}
	if (volumeDb > maxDb || volumeDb < minDb) {
		volumeDb = Math.min(maxDb, Math.max(minDb, volumeDb));
		limitedBy = "range";
	}
	return { volumeDb: Math.round(volumeDb * 10) / 10, limitedBy };
}
