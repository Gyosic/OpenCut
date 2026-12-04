/**
 * Regenerate the A/V sync fixtures: bun e2e/fixtures/make-av-sync.ts
 * av-sync-1080p60.webm: 1920x1080, 60 fps, 4 s, black with a white frame
 *   at each FLASH_FRAMES index (VP8, the only encoder Playwright ffmpeg has).
 * av-sync-beeps.wav: 48 kHz mono, 4 s, a 30 ms 1 kHz beep starting exactly
 *   at each flash (frame / 60 s).
 */
import { spawnSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";

export const FLASH_FRAMES = [60, 150, 210];
const FPS = 60;
const SECONDS = 4;

const root = join(homedir(), ".cache", "ms-playwright");
const directory = readdirSync(root).find((name) => name.startsWith("ffmpeg-"));
if (!directory)
	throw new Error("Playwright ffmpeg is required to regenerate fixtures");
const canvas = createCanvas(1920, 1080);
const ctx = canvas.getContext("2d");
ctx.fillStyle = "#000";
ctx.fillRect(0, 0, 1920, 1080);
const black = canvas.toBuffer("image/jpeg", 90);
ctx.fillStyle = "#fff";
ctx.fillRect(0, 0, 1920, 1080);
const white = canvas.toBuffer("image/jpeg", 90);
const frames = Array.from({ length: FPS * SECONDS }, (_, frame) =>
	FLASH_FRAMES.includes(frame) ? white : black,
);
const result = spawnSync(
	join(root, directory, "ffmpeg-linux"),
	[
		"-y",
		"-f",
		"image2pipe",
		"-framerate",
		String(FPS),
		"-c:v",
		"mjpeg",
		"-i",
		"pipe:0",
		"-c:v",
		"libvpx",
		"-b:v",
		"1M",
		"-g",
		"30",
		"-pix_fmt",
		"yuv420p",
		join(import.meta.dir, "av-sync-1080p60.webm"),
	],
	{ input: Buffer.concat(frames) },
);
if (result.status !== 0) throw new Error(String(result.stderr));

const rate = 48_000;
const samples = rate * SECONDS;
const data = Buffer.alloc(samples * 2);
for (const frame of FLASH_FRAMES) {
	const start = Math.round((frame / FPS) * rate);
	for (let i = 0; i < rate * 0.03; i++)
		data.writeInt16LE(
			Math.round(Math.sin((2 * Math.PI * 1000 * i) / rate) * 20000),
			(start + i) * 2,
		);
}
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + data.length, 4);
header.write("WAVE", 8);
header.write("fmt ", 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(rate, 24);
header.writeUInt32LE(rate * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write("data", 36);
header.writeUInt32LE(data.length, 40);
writeFileSync(
	join(import.meta.dir, "av-sync-beeps.wav"),
	Buffer.concat([header, data]),
);
