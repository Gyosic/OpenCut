import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { getTracks, openNewProject } from "./helpers";

/**
 * Real Korean speech recognition (K-031). Opt-in: E2E_STT=1, network access
 * (downloads public test speech and the Whisper model, both free).
 * E2E_STT_MODEL picks the model (default whisper-small). With E2E_GPU=1 the
 * model can run on WebGPU.
 *
 * Speech: the first sentences of the Zeroth-Korean test split
 * (Bingsu/zeroth-korean, CC BY 4.0) joined with 1 s pauses. The test checks
 * that captions are Korean, measures the character error rate against the
 * reference text and that each sentence's first caption starts no more
 * than 0.3 s before or 0.75 s after its speech.
 */
test.skip(!process.env.E2E_STT, "set E2E_STT=1 (downloads speech and model)");

const SENTENCES = Number(process.env.E2E_STT_SENTENCES ?? 5);
const MODEL = process.env.E2E_STT_MODEL ?? "whisper-small";

type Row = {
	row: { text: string; audio: Array<{ src: string }> | { src: string } };
};

/** Levenshtein distance over characters, spaces removed. */
function characterErrorRate({
	reference,
	hypothesis,
}: {
	reference: string;
	hypothesis: string;
}) {
	const a = [...reference.replace(/\s+/g, "")];
	const b = [...hypothesis.replace(/[\s.,?!]+/g, "")];
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const current = [i];
		for (let j = 1; j <= b.length; j++)
			current[j] = Math.min(
				previous[j] + 1,
				current[j - 1] + 1,
				previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
			);
		previous = current;
	}
	return previous[b.length] / a.length;
}

test("Korean speech becomes timed Korean captions", async ({
	page,
	request,
}) => {
	test.setTimeout(2_400_000);
	const rows = (
		(await (
			await request.get(
				`https://datasets-server.huggingface.co/rows?dataset=Bingsu/zeroth-korean&config=default&split=test&offset=${Number(process.env.E2E_STT_OFFSET ?? 0)}&length=${SENTENCES}`,
			)
		).json()) as { rows: Row[] }
	).rows;
	const clips = await Promise.all(
		rows.map(async ({ row }) => {
			const audio = Array.isArray(row.audio) ? row.audio[0] : row.audio;
			const bytes = await (await request.get(audio.src)).body();
			return { text: row.text, flac: bytes.toString("base64") };
		}),
	);

	await openNewProject({ page, request });
	// FLAC → one 16 kHz WAV with 1 s pauses between sentences.
	const joined = await page.evaluate(
		async (list) => {
			const rate = 16000;
			const parts: Float32Array[] = [];
			const starts: number[] = [];
			let length = 0;
			for (const base64 of list) {
				const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
				const buffer = await new OfflineAudioContext(
					1,
					1,
					rate,
				).decodeAudioData(bytes.buffer);
				starts.push(length / rate);
				parts.push(buffer.getChannelData(0));
				length += buffer.length + rate;
			}
			const pcm = new Int16Array(length);
			let offset = 0;
			for (const part of parts) {
				for (let i = 0; i < part.length; i++)
					pcm[offset + i] = Math.max(-1, Math.min(1, part[i])) * 32767;
				offset += part.length + rate;
			}
			const header = new DataView(new ArrayBuffer(44));
			const text = (at: number, value: string) => {
				for (let i = 0; i < value.length; i++)
					header.setUint8(at + i, value.charCodeAt(i));
			};
			text(0, "RIFF");
			header.setUint32(4, 36 + pcm.byteLength, true);
			text(8, "WAVEfmt ");
			header.setUint32(16, 16, true);
			header.setUint16(20, 1, true);
			header.setUint16(22, 1, true);
			header.setUint32(24, rate, true);
			header.setUint32(28, rate * 2, true);
			header.setUint16(32, 2, true);
			header.setUint16(34, 16, true);
			text(36, "data");
			header.setUint32(40, pcm.byteLength, true);
			const wav = new Uint8Array(44 + pcm.byteLength);
			wav.set(new Uint8Array(header.buffer), 0);
			wav.set(new Uint8Array(pcm.buffer), 44);
			let binary = "";
			for (let i = 0; i < wav.length; i += 0x8000)
				binary += String.fromCharCode(...wav.subarray(i, i + 0x8000));
			return { wav: btoa(binary), starts, seconds: length / rate };
		},
		clips.map((clip) => clip.flac),
	);
	const wavPath = test.info().outputPath("korean-speech.wav");
	await writeFile(wavPath, Buffer.from(joined.wav, "base64"));

	await page.getByRole("button", { name: "Media", exact: true }).click();
	await page
		.locator('input[type="file"]:not([accept=".opencut"])')
		.first()
		.setInputFiles(wavPath);
	const tile = page
		.locator("div.group", {
			has: page.locator('span[title="korean-speech.wav"]'),
		})
		.first();
	await tile.hover();
	await tile.locator("button").first().click();
	await expect
		.poll(
			async () =>
				(await getTracks({ request }))
					.filter((track) => track.role === "audio")
					.flatMap((track) => track.clips).length,
		)
		.toBe(1);
	await page.getByRole("button", { name: "Captions", exact: true }).click();
	await page
		.getByRole("combobox", { name: "Speech recognition model" })
		.selectOption(MODEL);
	await page.getByRole("combobox").filter({ hasText: "Auto detect" }).click();
	await page.getByRole("option", { name: "Korean", exact: true }).click();

	const started = Date.now();
	await page
		.getByRole("button", { name: "Generate speech captions", exact: true })
		.click();
	await expect(page.locator('[data-element-type="text"]').first()).toBeVisible({
		timeout: 2_300_000,
	});
	const seconds = (Date.now() - started) / 1000;

	const captions = (await getTracks({ request }))
		.filter((track) => track.type === "text")
		.flatMap(
			(track) =>
				track.clips as Array<{ start: number; end: number; text?: string }>,
		)
		.sort((a, b) => a.start - b.start);
	const hypothesis = captions.map((caption) => caption.text ?? "").join(" ");
	const reference = clips.map((clip) => clip.text).join(" ");
	const cer = characterErrorRate({ reference, hypothesis });
	// Where speech really starts in each sentence (20 ms RMS, 30 dB under
	// the loud parts): recordings begin with some silence.
	const wav = Buffer.from(joined.wav, "base64");
	const pcm = new Int16Array(
		wav.buffer,
		wav.byteOffset + 44,
		(wav.length - 44) / 2,
	);
	const frame = 320;
	const rms: number[] = [];
	for (let i = 0; i + frame <= pcm.length; i += frame) {
		let sum = 0;
		for (let j = i; j < i + frame; j++) sum += (pcm[j] / 32768) ** 2;
		rms.push(Math.sqrt(sum / frame));
	}
	const loud = [...rms].sort((a, b) => a - b)[
		Math.floor((rms.length - 1) * 0.95)
	];
	const threshold = Math.max(0.003, loud * 0.03);
	const speechStarts = joined.starts.map((start) => {
		let f = Math.floor(start / 0.02);
		while (f < rms.length && rms[f] < threshold) f++;
		return f * 0.02;
	});
	// First caption of each sentence against its speech onset (Whisper alone
	// put some up to 3.8 s early, inside the pause).
	const onsets = speechStarts.map((speech, index) => {
		const from = joined.starts[index];
		const first = captions.find((caption) => caption.end > from + 0.05);
		return first ? Number((first.start - speech).toFixed(2)) : null;
	});
	const device = await page.evaluate(() =>
		"gpu" in navigator ? "webgpu-capable" : "cpu",
	);
	console.log(
		"KOREAN_STT",
		JSON.stringify({
			model: MODEL,
			gpu: Boolean(process.env.E2E_GPU),
			device,
			audioSeconds: Number(joined.seconds.toFixed(1)),
			recognitionSeconds: Number(seconds.toFixed(1)),
			captions: captions.length,
			cer: Number(cer.toFixed(3)),
			onsets,
		}),
	);
	console.log(
		"KOREAN_STT_CAPTIONS",
		JSON.stringify(
			captions.map((caption) => [
				Number(caption.start.toFixed(2)),
				Number(caption.end.toFixed(2)),
				caption.text,
			]),
		),
	);
	console.log("KOREAN_STT_TEXT", JSON.stringify({ reference, hypothesis }));

	expect(/[가-힣]/.test(hypothesis)).toBe(true);
	expect(cer).toBeLessThan(0.35);
	for (const onset of onsets) {
		expect(onset).not.toBeNull();
		// Never before the speech (D-047); Whisper may start a word a little late.
		expect(onset as number).toBeGreaterThan(-0.3);
		expect(onset as number).toBeLessThan(0.75);
	}
});
