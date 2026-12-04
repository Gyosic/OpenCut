import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import type { MediaAsset } from "@/media/types";
import type { FramePixels } from "@/services/vision/service";

/** Longest side of analysed frames; YuNet scales to 640 anyway. */
export const ANALYSIS_SIDE = 640;

export type SampleFrames = (args: {
	asset: MediaAsset;
	/** Source-media seconds to decode, ascending. */
	times: number[];
	signal: AbortSignal;
}) => AsyncIterable<FramePixels & { index: number }>;

const pixels = (canvas: HTMLCanvasElement | OffscreenCanvas): FramePixels => {
	const context = canvas.getContext("2d") as
		| CanvasRenderingContext2D
		| OffscreenCanvasRenderingContext2D
		| null;
	if (!context) throw new Error("No 2D context for frame analysis");
	return {
		width: canvas.width,
		height: canvas.height,
		rgba: context.getImageData(0, 0, canvas.width, canvas.height).data,
	};
};

/** Decode frames of a video (or the single frame of an image) for analysis. */
export const sampleFrames: SampleFrames = async function* ({
	asset,
	times,
	signal,
}) {
	if (asset.type === "image") {
		const bitmap = await createImageBitmap(asset.file);
		const scale = Math.min(
			1,
			ANALYSIS_SIDE / Math.max(bitmap.width, bitmap.height),
		);
		const canvas = new OffscreenCanvas(
			Math.max(1, Math.round(bitmap.width * scale)),
			Math.max(1, Math.round(bitmap.height * scale)),
		);
		canvas
			.getContext("2d")
			?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		yield { index: 0, ...pixels(canvas) };
		return;
	}
	const input = new Input({
		source: new BlobSource(asset.file),
		formats: ALL_FORMATS,
	});
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track || !(await track.canDecode()))
			throw new Error("This video cannot be decoded");
		const scale = Math.min(
			1,
			ANALYSIS_SIDE / Math.max(track.displayWidth, track.displayHeight),
		);
		const sink = new CanvasSink(track, {
			width: Math.max(1, Math.round(track.displayWidth * scale)),
			height: Math.max(1, Math.round(track.displayHeight * scale)),
			fit: "fill",
			poolSize: 2,
		});
		let index = 0;
		for await (const wrapped of sink.canvasesAtTimestamps(times)) {
			if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
			if (wrapped) yield { index, ...pixels(wrapped.canvas) };
			index++;
		}
	} finally {
		input.dispose();
	}
};
