/** Regenerate the three-colour hard-cut fixture: bun e2e/fixtures/make-scenes.ts */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";

const root = join(homedir(), ".cache", "ms-playwright");
const directory = readdirSync(root).find((name) => name.startsWith("ffmpeg-"));
if (!directory)
	throw new Error("Playwright ffmpeg is required to regenerate fixtures");
const canvas = createCanvas(160, 90);
const ctx = canvas.getContext("2d");
const frames: Buffer[] = [];
for (const color of ["#ff0000", "#00ff00", "#0000ff"]) {
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 160, 90);
	for (let frame = 0; frame < 10; frame++)
		frames.push(canvas.toBuffer("image/jpeg"));
}
const result = spawnSync(
	join(root, directory, "ffmpeg-linux"),
	[
		"-y",
		"-f",
		"image2pipe",
		"-framerate",
		"10",
		"-c:v",
		"mjpeg",
		"-i",
		"pipe:0",
		"-c:v",
		"libvpx",
		"-b:v",
		"100k",
		"-pix_fmt",
		"yuv420p",
		join(import.meta.dir, "scenes-3s.webm"),
	],
	{ input: Buffer.concat(frames) },
);
if (result.status !== 0) throw new Error(String(result.stderr));
