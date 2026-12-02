/**
 * Built-in sound effects (T4.6, D-033). Every effect is synthesized here
 * from oscillators and seeded noise, so the library ships no third-party
 * recordings: no licence to track, no download, works offline. Output is
 * deterministic (same samples every time), mono, peak-normalized.
 */

export const SFX_SAMPLE_RATE = 44100;

export type SoundEffectCategory = "transition" | "ui" | "impact" | "foley";

export interface LocalSoundEffect {
	id: string;
	name: string;
	nameKo: string;
	category: SoundEffectCategory;
	duration: number;
	keywords: string[];
}

type Render = (args: {
	sampleRate: number;
	noise: () => number;
}) => Float32Array;

const TAU = Math.PI * 2;

/** Mulberry32: tiny seeded PRNG, so noise is the same on every render. */
function seededNoise(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
	};
}

const buffer = (seconds: number, sampleRate: number) =>
	new Float32Array(Math.round(seconds * sampleRate));

/** Attack/decay envelope: linear rise over `attack` s, exponential decay. */
const env = (t: number, attack: number, decay: number) =>
	t < attack ? t / attack : Math.exp(-(t - attack) / decay);

/** Sine with a frequency that moves along `freqAt(t)`, phase-continuous. */
function sweep({
	out,
	sampleRate,
	freqAt,
	gainAt,
	from = 0,
	wave = Math.sin,
}: {
	out: Float32Array;
	sampleRate: number;
	freqAt: (t: number) => number;
	gainAt: (t: number) => number;
	from?: number;
	wave?: (phase: number) => number;
}) {
	let phase = 0;
	for (let i = Math.round(from * sampleRate); i < out.length; i++) {
		const t = i / sampleRate - from;
		phase += (TAU * freqAt(t)) / sampleRate;
		out[i] += wave(phase) * gainAt(t);
	}
}

/** State-variable band-pass over noise with a moving centre frequency. */
function bandNoise({
	out,
	sampleRate,
	noise,
	centerAt,
	gainAt,
	q = 1.5,
}: {
	out: Float32Array;
	sampleRate: number;
	noise: () => number;
	centerAt: (t: number) => number;
	gainAt: (t: number) => number;
	q?: number;
}) {
	let low = 0;
	let band = 0;
	for (let i = 0; i < out.length; i++) {
		const t = i / sampleRate;
		const f =
			2 *
			Math.sin((Math.PI * Math.min(centerAt(t), sampleRate / 6)) / sampleRate);
		const high = noise() - low - band / q;
		band += f * high;
		low += f * band;
		out[i] += band * gainAt(t);
	}
}

const square = (phase: number) => (Math.sin(phase) >= 0 ? 1 : -1);

const bell = (
	out: Float32Array,
	sampleRate: number,
	freq: number,
	at: number,
) => {
	for (const [ratio, gain, decay] of [
		[1, 1, 0.5],
		[2.76, 0.4, 0.25],
		[5.4, 0.2, 0.12],
	] as const)
		sweep({
			out,
			sampleRate,
			from: at,
			freqAt: () => freq * ratio,
			gainAt: (t) => gain * env(t, 0.004, decay),
		});
};

const click = (
	out: Float32Array,
	sampleRate: number,
	noise: () => number,
	at: number,
	length = 0.012,
	gain = 1,
) => {
	const start = Math.round(at * sampleRate);
	const count = Math.round(length * sampleRate);
	let previous = 0;
	for (let i = 0; i < count && start + i < out.length; i++) {
		// First difference = crude high-pass, so it ticks instead of hisses.
		const value = noise();
		out[start + i] += (value - previous) * gain * Math.exp(-i / (count / 4));
		previous = value;
	}
};

const RENDERERS: Record<
	string,
	{ meta: Omit<LocalSoundEffect, "id">; render: Render }
> = {
	whoosh: {
		meta: {
			name: "Whoosh",
			nameKo: "휙",
			category: "transition",
			duration: 0.8,
			keywords: ["whoosh", "swish", "transition", "swipe", "휙", "전환"],
		},
		render: ({ sampleRate, noise }) => {
			const out = buffer(0.8, sampleRate);
			bandNoise({
				out,
				sampleRate,
				noise,
				centerAt: (t) => 400 + 3200 * Math.sin((Math.PI * t) / 0.8),
				gainAt: (t) => Math.sin((Math.PI * t) / 0.8) ** 2,
				q: 2,
			});
			return out;
		},
	},
	rise: {
		meta: {
			name: "Riser",
			nameKo: "상승음",
			category: "transition",
			duration: 1.5,
			keywords: ["rise", "riser", "build", "up", "tension", "상승"],
		},
		render: ({ sampleRate, noise }) => {
			const out = buffer(1.5, sampleRate);
			sweep({
				out,
				sampleRate,
				freqAt: (t) => 200 * 2 ** (t * 2),
				gainAt: (t) => 0.5 * (t / 1.5) * (t < 1.45 ? 1 : (1.5 - t) / 0.05),
			});
			bandNoise({
				out,
				sampleRate,
				noise,
				centerAt: (t) => 500 + 4000 * (t / 1.5),
				gainAt: (t) => 0.8 * (t / 1.5) ** 2 * (t < 1.45 ? 1 : (1.5 - t) / 0.05),
			});
			return out;
		},
	},
	pop: {
		meta: {
			name: "Pop",
			nameKo: "뽁",
			category: "ui",
			duration: 0.15,
			keywords: ["pop", "bubble", "appear", "뽁", "등장"],
		},
		render: ({ sampleRate }) => {
			const out = buffer(0.15, sampleRate);
			sweep({
				out,
				sampleRate,
				freqAt: (t) => 900 * Math.exp(-t * 18) + 250,
				gainAt: (t) => env(t, 0.002, 0.03),
			});
			return out;
		},
	},
	click: {
		meta: {
			name: "Click",
			nameKo: "딸깍",
			category: "ui",
			duration: 0.08,
			keywords: ["click", "tap", "button", "mouse", "딸깍", "클릭"],
		},
		render: ({ sampleRate, noise }) => {
			const out = buffer(0.08, sampleRate);
			click(out, sampleRate, noise, 0, 0.01);
			sweep({
				out,
				sampleRate,
				freqAt: () => 2200,
				gainAt: (t) => 0.3 * env(t, 0.001, 0.008),
			});
			return out;
		},
	},
	ding: {
		meta: {
			name: "Ding",
			nameKo: "띵",
			category: "ui",
			duration: 1.2,
			keywords: ["ding", "bell", "correct", "point", "띵", "정답", "종"],
		},
		render: ({ sampleRate }) => {
			const out = buffer(1.2, sampleRate);
			bell(out, sampleRate, 1046.5, 0);
			return out;
		},
	},
	success: {
		meta: {
			name: "Success chime",
			nameKo: "성공 효과음",
			category: "ui",
			duration: 1.1,
			keywords: [
				"success",
				"chime",
				"complete",
				"win",
				"level up",
				"성공",
				"완료",
			],
		},
		render: ({ sampleRate }) => {
			const out = buffer(1.1, sampleRate);
			[523.25, 659.25, 783.99].forEach((freq, index) => {
				bell(out, sampleRate, freq, index * 0.11);
			});
			return out;
		},
	},
	error: {
		meta: {
			name: "Error buzz",
			nameKo: "오답 버저",
			category: "ui",
			duration: 0.6,
			keywords: ["error", "wrong", "buzz", "fail", "오답", "실패", "땡"],
		},
		render: ({ sampleRate }) => {
			const out = buffer(0.6, sampleRate);
			for (const at of [0, 0.3])
				sweep({
					out,
					sampleRate,
					from: at,
					wave: square,
					freqAt: () => 150,
					gainAt: (t) => (t < 0.24 ? 0.4 * Math.min(1, (0.24 - t) / 0.02) : 0),
				});
			return out;
		},
	},
	notification: {
		meta: {
			name: "Notification",
			nameKo: "알림",
			category: "ui",
			duration: 0.5,
			keywords: ["notification", "message", "alert", "ping", "알림", "메시지"],
		},
		render: ({ sampleRate }) => {
			const out = buffer(0.5, sampleRate);
			for (const [at, freq] of [
				[0, 880],
				[0.12, 1318.5],
			] as const)
				sweep({
					out,
					sampleRate,
					from: at,
					freqAt: () => freq,
					gainAt: (t) => 0.7 * env(t, 0.005, 0.08),
				});
			return out;
		},
	},
	impact: {
		meta: {
			name: "Impact boom",
			nameKo: "쿵",
			category: "impact",
			duration: 1.5,
			keywords: ["impact", "boom", "hit", "drop", "bass", "쿵", "충격"],
		},
		render: ({ sampleRate, noise }) => {
			const out = buffer(1.5, sampleRate);
			sweep({
				out,
				sampleRate,
				freqAt: (t) => 40 + 80 * Math.exp(-t * 8),
				gainAt: (t) => env(t, 0.003, 0.4),
			});
			bandNoise({
				out,
				sampleRate,
				noise,
				centerAt: () => 900,
				gainAt: (t) => 0.8 * env(t, 0.001, 0.05),
				q: 0.7,
			});
			return out;
		},
	},
	beep: {
		meta: {
			name: "Censor beep",
			nameKo: "삐 처리",
			category: "ui",
			duration: 1,
			keywords: ["beep", "censor", "bleep", "삐", "검열"],
		},
		render: ({ sampleRate }) => {
			const out = buffer(1, sampleRate);
			sweep({
				out,
				sampleRate,
				freqAt: () => 1000,
				gainAt: (t) => 0.6 * Math.min(1, t / 0.005, (1 - t) / 0.005),
			});
			return out;
		},
	},
	shutter: {
		meta: {
			name: "Camera shutter",
			nameKo: "카메라 셔터",
			category: "foley",
			duration: 0.35,
			keywords: [
				"camera",
				"shutter",
				"photo",
				"snapshot",
				"카메라",
				"사진",
				"찰칵",
			],
		},
		render: ({ sampleRate, noise }) => {
			const out = buffer(0.35, sampleRate);
			click(out, sampleRate, noise, 0, 0.03, 1);
			click(out, sampleRate, noise, 0.12, 0.05, 0.8);
			return out;
		},
	},
	typing: {
		meta: {
			name: "Keyboard typing",
			nameKo: "타자 소리",
			category: "foley",
			duration: 1.6,
			keywords: [
				"typing",
				"keyboard",
				"type",
				"text",
				"타자",
				"키보드",
				"자막",
			],
		},
		render: ({ sampleRate, noise }) => {
			const out = buffer(1.6, sampleRate);
			let at = 0.02;
			while (at < 1.5) {
				click(out, sampleRate, noise, at, 0.008, 0.6 + 0.4 * Math.abs(noise()));
				at += 0.07 + 0.08 * Math.abs(noise());
			}
			return out;
		},
	},
};

export const LOCAL_SOUND_EFFECTS: LocalSoundEffect[] = Object.entries(
	RENDERERS,
).map(([id, { meta }]) => ({ id, ...meta }));

export function getLocalSoundEffect({
	id,
}: {
	id: string;
}): LocalSoundEffect | null {
	return LOCAL_SOUND_EFFECTS.find((effect) => effect.id === id) ?? null;
}

/** Case-insensitive match on id, names and keywords (Korean included). */
export function searchLocalSoundEffects({
	query,
}: {
	query: string;
}): LocalSoundEffect[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return LOCAL_SOUND_EFFECTS;
	return LOCAL_SOUND_EFFECTS.filter((effect) =>
		[effect.id, effect.name, effect.nameKo, ...effect.keywords].some((text) =>
			text.toLowerCase().includes(needle),
		),
	);
}

const PEAK = 10 ** (-3 / 20);

/** Mono samples at `sampleRate`, peak -3 dBFS, 5 ms fade-out at the end. */
export function renderLocalSoundEffect({
	id,
	sampleRate = SFX_SAMPLE_RATE,
}: {
	id: string;
	sampleRate?: number;
}): Float32Array {
	const entry = RENDERERS[id];
	if (!entry) throw new Error(`Unknown sound effect: ${id}`);
	let seed = 0;
	for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
	const samples = entry.render({ sampleRate, noise: seededNoise(seed) });
	let peak = 0;
	for (const value of samples) peak = Math.max(peak, Math.abs(value));
	const scale = peak > 0 ? PEAK / peak : 0;
	const tail = Math.round(0.005 * sampleRate);
	for (let i = 0; i < samples.length; i++) {
		const fade = Math.min(1, (samples.length - 1 - i) / tail);
		samples[i] *= scale * fade;
	}
	return samples;
}

/** 16-bit PCM mono WAV bytes. */
export function encodeWav({
	samples,
	sampleRate,
}: {
	samples: Float32Array;
	sampleRate: number;
}): Uint8Array {
	const bytes = new Uint8Array(44 + samples.length * 2);
	const view = new DataView(bytes.buffer);
	const text = (offset: number, value: string) => {
		for (let i = 0; i < value.length; i++)
			view.setUint8(offset + i, value.charCodeAt(i));
	};
	text(0, "RIFF");
	view.setUint32(4, 36 + samples.length * 2, true);
	text(8, "WAVE");
	text(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, "data");
	view.setUint32(40, samples.length * 2, true);
	for (let i = 0; i < samples.length; i++) {
		const value = Math.max(-1, Math.min(1, samples[i]));
		view.setInt16(
			44 + i * 2,
			value < 0 ? value * 0x8000 : value * 0x7fff,
			true,
		);
	}
	return bytes;
}
