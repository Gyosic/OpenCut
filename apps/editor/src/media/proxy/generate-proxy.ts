import { proxySize } from "./proxy-size";

/**
 * Encodes a video-only 720p WebM (VP8) copy in the browser with WebCodecs
 * through mediabunny. The source file is only read (D-044).
 */
export async function generateProxy({
	file,
	width,
	height,
	onProgress,
	signal,
}: {
	file: File;
	width: number;
	height: number;
	onProgress?: (progress: number) => void;
	signal?: AbortSignal;
}): Promise<File> {
	const size = proxySize({ width, height });
	if (!size) throw new Error("This video is already small enough");
	const {
		ALL_FORMATS,
		BlobSource,
		BufferTarget,
		Conversion,
		Input,
		Output,
		QUALITY_MEDIUM,
		WebMOutputFormat,
	} = await import("mediabunny");
	const input = new Input({
		source: new BlobSource(file),
		formats: ALL_FORMATS,
	});
	try {
		const output = new Output({
			format: new WebMOutputFormat(),
			target: new BufferTarget(),
		});
		const conversion = await Conversion.init({
			input,
			output,
			video: {
				width: size.width,
				height: size.height,
				fit: "fill",
				codec: "vp8",
				bitrate: QUALITY_MEDIUM,
			},
			audio: { discard: true },
		});
		if (!conversion.isValid)
			throw new Error(
				`Cannot convert: ${conversion.discardedTracks.map((track) => track.reason).join(", ")}`,
			);
		conversion.onProgress = (progress) => onProgress?.(progress);
		const abort = () => void conversion.cancel();
		signal?.addEventListener("abort", abort, { once: true });
		try {
			await conversion.execute();
		} finally {
			signal?.removeEventListener("abort", abort);
		}
		const buffer = output.target.buffer;
		if (!buffer) throw new Error("Proxy encoding produced no data");
		return new File([buffer], `${file.name}.proxy.webm`, {
			type: "video/webm",
		});
	} finally {
		input.dispose();
	}
}
