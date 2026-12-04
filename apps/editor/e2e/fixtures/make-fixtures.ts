/**
 * Generates the small media files the E2E tests import. Run once with
 * `bun e2e/fixtures/make-fixtures.ts`; the outputs are committed.
 *
 * - test-4s.webm: 4 s, 320x240, 25 fps VP8, a frame counter on a moving bar.
 *   Encoded with the ffmpeg build Playwright downloads (LGPL, VP8/WebM only).
 * - tone-3s.wav: 3 s, 440 Hz mono PCM.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";

const outDir = import.meta.dir;

function findPlaywrightFfmpeg(): string {
	const root = join(homedir(), ".cache", "ms-playwright");
	const dir = readdirSync(root).find((name) => name.startsWith("ffmpeg-"));
	if (!dir)
		throw new Error(
			"Playwright ffmpeg not found (bunx playwright install ffmpeg)",
		);
	return join(root, dir, "ffmpeg-linux");
}

function makeVideo() {
	const fps = 25;
	const seconds = 4;
	const width = 320;
	const height = 240;
	const frames: Buffer[] = [];
	for (let i = 0; i < fps * seconds; i++) {
		const canvas = createCanvas(width, height);
		const ctx = canvas.getContext("2d");
		ctx.fillStyle = `hsl(${(i * 3) % 360}, 60%, 35%)`;
		ctx.fillRect(0, 0, width, height);
		ctx.fillStyle = "#fff";
		ctx.fillRect((i / (fps * seconds)) * width, height - 30, 10, 30);
		ctx.font = "bold 48px sans-serif";
		ctx.fillText(String(i), 20, 80);
		frames.push(canvas.toBuffer("image/jpeg"));
	}
	const result = spawnSync(
		findPlaywrightFfmpeg(),
		[
			"-y",
			"-f",
			"image2pipe",
			"-framerate",
			String(fps),
			"-c:v",
			"mjpeg",
			"-i",
			"pipe:0",
			"-c:v",
			"libvpx",
			"-b:v",
			"300k",
			"-pix_fmt",
			"yuv420p",
			join(outDir, "test-4s.webm"),
		],
		{ input: Buffer.concat(frames) },
	);
	if (result.status !== 0) throw new Error(String(result.stderr));
}

function makeWav() {
	const sampleRate = 22_050;
	const samples = sampleRate * 3;
	const data = Buffer.alloc(samples * 2);
	for (let i = 0; i < samples; i++) {
		data.writeInt16LE(
			Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000),
			i * 2,
		);
	}
	const header = Buffer.alloc(44);
	header.write("RIFF", 0);
	header.writeUInt32LE(36 + data.length, 4);
	header.write("WAVE", 8);
	header.write("fmt ", 12);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20); // PCM
	header.writeUInt16LE(1, 22); // mono
	header.writeUInt32LE(sampleRate, 24);
	header.writeUInt32LE(sampleRate * 2, 28);
	header.writeUInt16LE(2, 32);
	header.writeUInt16LE(16, 34);
	header.write("data", 36);
	header.writeUInt32LE(data.length, 40);
	writeFileSync(join(outDir, "tone-3s.wav"), Buffer.concat([header, data]));
}

makeVideo();
makeWav();
console.log("fixtures written to", outDir);
