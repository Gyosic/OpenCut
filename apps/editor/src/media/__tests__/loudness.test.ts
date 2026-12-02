import { describe, expect, test } from "bun:test";
import { measureLoudness, normalizationGain } from "../loudness";

function sine({
	frequency = 997,
	amplitude,
	seconds,
	sampleRate = 48000,
}: {
	frequency?: number;
	amplitude: number;
	seconds: number;
	sampleRate?: number;
}) {
	const samples = new Float32Array(Math.round(seconds * sampleRate));
	for (let i = 0; i < samples.length; i++) {
		samples[i] =
			amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
	}
	return samples;
}

describe("measureLoudness (BS.1770-4)", () => {
	test("a full-scale 997 Hz sine on one channel reads -3.01 LUFS (EBU reference)", () => {
		for (const sampleRate of [44100, 48000]) {
			const result = measureLoudness({
				channels: [sine({ amplitude: 1, seconds: 3, sampleRate })],
				sampleRate,
			});
			expect(result.integratedLufs).toBeCloseTo(-3.01, 1);
			expect(result.samplePeakDb).toBeCloseTo(0, 2);
		}
	});

	test("stereo sums channel power and -20 dB lowers loudness by 20 LU", () => {
		const left = sine({ amplitude: 0.1, seconds: 2 });
		const stereo = measureLoudness({
			channels: [left, left],
			sampleRate: 48000,
		});
		expect(stereo.integratedLufs).toBeCloseTo(-3.01 - 20 + 3.01, 1);
		expect(stereo.samplePeakDb).toBeCloseTo(-20, 1);
	});

	test("the relative gate ignores quiet passages", () => {
		const loud = sine({ amplitude: 0.5, seconds: 2 });
		const withSilence = new Float32Array(loud.length * 3);
		withSilence.set(loud, 0);
		const gated = measureLoudness({
			channels: [withSilence],
			sampleRate: 48000,
		});
		const plain = measureLoudness({ channels: [loud], sampleRate: 48000 });
		expect(gated.integratedLufs as number).toBeCloseTo(
			plain.integratedLufs as number,
			0,
		);
	});

	test("silence and too-short audio have no loudness", () => {
		expect(
			measureLoudness({
				channels: [new Float32Array(48000)],
				sampleRate: 48000,
			}).integratedLufs,
		).toBeNull();
		expect(
			measureLoudness({
				channels: [sine({ amplitude: 1, seconds: 0.2 })],
				sampleRate: 48000,
			}).integratedLufs,
		).toBeNull();
	});
});

describe("normalizationGain", () => {
	const range = { minDb: -60, maxDb: 20 };
	test("raises a quiet clip to the target", () => {
		expect(
			normalizationGain({
				measurement: {
					integratedLufs: -30,
					samplePeakDb: -20,
					durationSeconds: 5,
				},
				targetLufs: -16,
				...range,
			}),
		).toEqual({ volumeDb: 14, limitedBy: null });
	});

	test("stops at the peak ceiling and at the volume range", () => {
		expect(
			normalizationGain({
				measurement: {
					integratedLufs: -30,
					samplePeakDb: -6,
					durationSeconds: 5,
				},
				targetLufs: -16,
				...range,
			}),
		).toEqual({ volumeDb: 5, limitedBy: "peak" });
		expect(
			normalizationGain({
				measurement: {
					integratedLufs: -60,
					samplePeakDb: -50,
					durationSeconds: 5,
				},
				targetLufs: -14,
				...range,
			}),
		).toEqual({ volumeDb: 20, limitedBy: "range" });
		expect(
			normalizationGain({
				measurement: {
					integratedLufs: null,
					samplePeakDb: -99,
					durationSeconds: 5,
				},
				targetLufs: -16,
				...range,
			}),
		).toBeNull();
	});
});
