import {
	env as transformersEnv,
	pipeline,
	RawImage,
	type ObjectDetectionPipeline,
} from "@huggingface/transformers";
import * as ort from "onnxruntime-web";
import type { Detection, DetectorKind } from "@/vision/types";
import {
	decodeYunet,
	YUNET_MODEL,
	yunetInputSize,
	yunetTensor,
} from "@/vision/yunet";

/**
 * Detection worker (T4.8, D-035). Models download once from the Hugging
 * Face Hub (like Whisper, D-021) and run on this device with ONNX Runtime
 * Web; frames never leave the browser.
 * - face: OpenCV YuNet 2023mar (MIT), checked against a pinned SHA-256.
 * - object: Xenova/yolos-tiny (Apache-2.0), COCO labels via Transformers.js.
 */

export const OBJECT_MODEL = "Xenova/yolos-tiny";

export type VisionWorkerMessage =
	| { type: "load"; kind: DetectorKind }
	| {
			type: "detect";
			id: number;
			kind: DetectorKind;
			width: number;
			height: number;
			rgba: ArrayBuffer;
			minScore: number;
	  };

export type VisionWorkerResponse =
	| { type: "loaded"; kind: DetectorKind }
	| { type: "result"; id: number; detections: Detection[] }
	| { type: "error"; id?: number; message: string };

// Transformers.js points the shared ONNX Runtime at its own CDN copy of the
// wasm binaries; keep that for YuNet too, so both use one runtime.
if (!ort.env.wasm.wasmPaths)
	ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${transformersEnv.version}/dist/`;

let face: Promise<ort.InferenceSession> | null = null;
let objects: Promise<ObjectDetectionPipeline> | null = null;

async function sha256(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)]
		.map((value) => value.toString(16).padStart(2, "0"))
		.join("");
}

async function loadFace(): Promise<ort.InferenceSession> {
	const url = `https://huggingface.co/${YUNET_MODEL.repo}/resolve/main/${YUNET_MODEL.file}`;
	const cache = await caches.open("opencut-vision-models");
	let response = await cache.match(url);
	if (!response) {
		const fetched = await fetch(url);
		if (!fetched.ok)
			throw new Error(`Face model download failed (${fetched.status})`);
		await cache.put(url, fetched.clone());
		response = fetched;
	}
	const bytes = await response.arrayBuffer();
	if ((await sha256(bytes)) !== YUNET_MODEL.sha256) {
		await cache.delete(url);
		throw new Error("Face model checksum mismatch");
	}
	return ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
}

async function loadObjects(): Promise<ObjectDetectionPipeline> {
	// The generic pipeline() overloads are too large for the type checker
	// to resolve here; the task string pins the result type.
	const create = pipeline as unknown as (
		task: "object-detection",
		model: string,
		options: { dtype: "q8" },
	) => Promise<ObjectDetectionPipeline>;
	return create("object-detection", OBJECT_MODEL, { dtype: "q8" });
}

function load(kind: DetectorKind) {
	if (kind === "face") {
		face ??= loadFace().catch((error) => {
			face = null;
			throw error;
		});
		return face;
	}
	objects ??= loadObjects().catch((error) => {
		objects = null;
		throw error;
	});
	return objects;
}

async function detectFaces({
	width,
	height,
	rgba,
	minScore,
}: {
	width: number;
	height: number;
	rgba: Uint8ClampedArray;
	minScore: number;
}): Promise<Detection[]> {
	const session = await (load("face") as Promise<ort.InferenceSession>);
	const size = yunetInputSize({ width, height });
	const source = new OffscreenCanvas(width, height);
	source
		.getContext("2d")
		?.putImageData(new ImageData(rgba, width, height), 0, 0);
	const scaled = new OffscreenCanvas(size.scaledWidth, size.scaledHeight);
	const context = scaled.getContext("2d");
	if (!context) throw new Error("No 2D context in the vision worker");
	context.drawImage(source, 0, 0, size.scaledWidth, size.scaledHeight);
	const pixels = context.getImageData(
		0,
		0,
		size.scaledWidth,
		size.scaledHeight,
	).data;
	const input = new ort.Tensor(
		"float32",
		yunetTensor({ rgba: pixels, ...size }),
		[1, 3, size.inputHeight, size.inputWidth],
	);
	const result = await session.run({ [session.inputNames[0]]: input });
	const outputs = Object.fromEntries(
		Object.entries(result).map(([name, tensor]) => [
			name,
			tensor.data as Float32Array,
		]),
	);
	return decodeYunet({ outputs, ...size, scoreThreshold: minScore });
}

async function detectObjects({
	width,
	height,
	rgba,
	minScore,
}: {
	width: number;
	height: number;
	rgba: Uint8ClampedArray;
	minScore: number;
}): Promise<Detection[]> {
	const detector = await (load("object") as Promise<ObjectDetectionPipeline>);
	const image = new RawImage(rgba, width, height, 4);
	const found = (await detector(image, {
		threshold: minScore,
		percentage: true,
	})) as Array<{
		label: string;
		score: number;
		box: { xmin: number; ymin: number; xmax: number; ymax: number };
	}>;
	return found.map(({ label, score, box }) => ({
		label,
		score,
		x: Math.max(0, box.xmin),
		y: Math.max(0, box.ymin),
		width: Math.min(1, box.xmax) - Math.max(0, box.xmin),
		height: Math.min(1, box.ymax) - Math.max(0, box.ymin),
	}));
}

self.onmessage = async (event: MessageEvent<VisionWorkerMessage>) => {
	const message = event.data;
	try {
		if (message.type === "load") {
			await load(message.kind);
			self.postMessage({
				type: "loaded",
				kind: message.kind,
			} satisfies VisionWorkerResponse);
			return;
		}
		const frame = {
			width: message.width,
			height: message.height,
			rgba: new Uint8ClampedArray(message.rgba),
			minScore: message.minScore,
		};
		const detections =
			message.kind === "face"
				? await detectFaces(frame)
				: await detectObjects(frame);
		self.postMessage({
			type: "result",
			id: message.id,
			detections,
		} satisfies VisionWorkerResponse);
	} catch (error) {
		self.postMessage({
			type: "error",
			id: message.type === "detect" ? message.id : undefined,
			message: error instanceof Error ? error.message : String(error),
		} satisfies VisionWorkerResponse);
	}
};
