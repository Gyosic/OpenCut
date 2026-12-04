import type { Detection, DetectorKind } from "@/vision/types";
import type { VisionWorkerMessage, VisionWorkerResponse } from "./worker";

export interface FramePixels {
	width: number;
	height: number;
	rgba: Uint8ClampedArray;
}

export type DetectFrame = (args: {
	kind: DetectorKind;
	frame: FramePixels;
	minScore: number;
	signal: AbortSignal;
}) => Promise<Detection[]>;

/**
 * Runs detection in one lazily created worker (T4.8). Cancelling a request
 * terminates the worker so a model download or inference stops too.
 */
export class VisionService {
	private worker: Worker | null = null;
	private nextId = 1;
	private pending = new Map<
		number,
		{ resolve: (value: Detection[]) => void; reject: (error: Error) => void }
	>();

	constructor(
		private readonly createWorker: () => Worker = () =>
			new Worker(new URL("./worker.ts", import.meta.url), {
				type: "module",
				name: "opencut-vision",
			}),
	) {}

	private ensureWorker(): Worker {
		if (this.worker) return this.worker;
		const worker = this.createWorker();
		worker.onmessage = (event: MessageEvent<VisionWorkerResponse>) => {
			const message = event.data;
			if (message.type === "result") {
				this.pending.get(message.id)?.resolve(message.detections);
				this.pending.delete(message.id);
			} else if (message.type === "error") {
				const failed =
					message.id === undefined ? [...this.pending.keys()] : [message.id];
				for (const id of failed) {
					this.pending.get(id)?.reject(new Error(message.message));
					this.pending.delete(id);
				}
			}
		};
		worker.onerror = (event) =>
			this.reset(new Error(event.message || "Vision worker crashed"));
		this.worker = worker;
		return worker;
	}

	private reset(error: Error) {
		this.worker?.terminate();
		this.worker = null;
		for (const { reject } of this.pending.values()) reject(error);
		this.pending.clear();
	}

	detect: DetectFrame = ({ kind, frame, minScore, signal }) =>
		new Promise((resolve, reject) => {
			if (signal.aborted)
				return reject(new DOMException("Cancelled", "AbortError"));
			const worker = this.ensureWorker();
			const id = this.nextId++;
			this.pending.set(id, { resolve, reject });
			signal.addEventListener(
				"abort",
				() => this.reset(new DOMException("Cancelled", "AbortError") as Error),
				{ once: true },
			);
			const rgba = frame.rgba.slice().buffer;
			worker.postMessage(
				{
					type: "detect",
					id,
					kind,
					width: frame.width,
					height: frame.height,
					rgba,
					minScore,
				} satisfies VisionWorkerMessage,
				[rgba],
			);
		});
}

let shared: VisionService | null = null;
export const visionService = () => {
	shared ??= new VisionService();
	return shared;
};
