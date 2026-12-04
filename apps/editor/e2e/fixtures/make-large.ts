/**
 * Regenerate the proxy fixture: bun e2e/fixtures/make-large.ts
 * large-1440p-1s.webm: 2560x1440, 15 fps, 1 s, video only. Left half red,
 * right half blue, so a scaled-down proxy still shows the same picture.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";

const root = join(homedir(), ".cache", "ms-playwright");
const directory = readdirSync(root).find((name) => name.startsWith("ffmpeg-"));
if (!directory)
	throw new Error("Playwright ffmpeg is required to regenerate fixtures");
const canvas = createCanvas(2560, 1440);
const ctx = canvas.getContext("2d");
ctx.fillStyle = "rgb(220, 30, 30)";
ctx.fillRect(0, 0, 1280, 1440);
ctx.fillStyle = "rgb(30, 30, 220)";
ctx.fillRect(1280, 0, 1280, 1440);
const frame = canvas.toBuffer("image/jpeg", 90);
const result = spawnSync(
	join(root, directory, "ffmpeg-linux"),
	[
		"-y",
		"-f",
		"image2pipe",
		"-framerate",
		"15",
		"-c:v",
		"mjpeg",
		"-i",
		"pipe:0",
		"-c:v",
		"libvpx",
		"-b:v",
		"300k",
		"-g",
		"15",
		"-pix_fmt",
		"yuv420p",
		join(import.meta.dir, "large-1440p-1s.webm"),
	],
	{ input: Buffer.concat(Array.from({ length: 15 }, () => frame)) },
);
if (result.status !== 0) throw new Error(String(result.stderr));
