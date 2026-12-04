import { expect, test } from "bun:test";
import { TranscriptionService } from "@/services/transcription/service";
import type {
	WorkerMessage,
	WorkerResponse,
} from "@/services/transcription/worker";

class FakeWorker extends EventTarget {
	messages: WorkerMessage[] = [];
	terminated = false;
	postMessage(message: WorkerMessage) {
		this.messages.push(message);
	}
	terminate() {
		this.terminated = true;
	}
	emit(data: WorkerResponse) {
		this.dispatchEvent(new MessageEvent("message", { data }));
	}
}
const completed: WorkerResponse = {
	type: "transcribe-complete",
	text: "안녕하세요",
	segments: [{ text: "안녕하세요", start: 1, end: 2 }],
	words: [{ text: "안녕하세요", start: 1, end: 2 }],
};
function setup() {
	const workers: FakeWorker[] = [];
	const service = new TranscriptionService({
		createWorker: () => {
			const worker = new FakeWorker();
			workers.push(worker);
			return worker as unknown as Worker;
		},
	});
	return { service, workers };
}

test("delivers word timings and language, reusing a loaded model", async () => {
	const { service, workers } = setup();
	const run = service.transcribe({
		audioData: new Float32Array(100),
		language: "ko",
		modelId: "whisper-tiny",
	});
	expect(workers[0].messages[0]).toEqual({
		type: "init",
		modelId: "onnx-community/whisper-tiny_timestamped",
	});
	workers[0].emit({ type: "init-complete" });
	expect(workers[0].messages[1]).toMatchObject({
		type: "transcribe",
		language: "ko",
	});
	workers[0].emit(completed);
	expect(await run).toMatchObject({
		language: "ko",
		words: [{ text: "안녕하세요", start: 1, end: 2 }],
	});
	const again = service.transcribe({
		audioData: new Float32Array(100),
		modelId: "whisper-tiny",
	});
	expect(workers).toHaveLength(1);
	expect(workers[0].messages[2].type).toBe("transcribe");
	workers[0].emit(completed);
	await again;
	service.terminate();
});

test("abort during model download terminates the worker and a retry ignores old events", async () => {
	const { service, workers } = setup();
	const controller = new AbortController();
	const run = service.transcribe({
		audioData: new Float32Array(100),
		signal: controller.signal,
	});
	controller.abort();
	await expect(run).rejects.toMatchObject({ name: "AbortError" });
	expect(workers[0].terminated).toBe(true);
	const retry = service.transcribe({ audioData: new Float32Array(100) });
	workers[0].emit(completed);
	expect(workers[1].messages).toHaveLength(1);
	workers[1].emit({ type: "init-complete" });
	workers[1].emit(completed);
	await expect(retry).resolves.toMatchObject({ text: "안녕하세요" });
	service.terminate();
});

test("rejects simultaneous requests without corrupting the active job", async () => {
	const { service, workers } = setup();
	const run = service.transcribe({ audioData: new Float32Array(100) });
	await expect(
		service.transcribe({ audioData: new Float32Array(100) }),
	).rejects.toThrow("Another transcription");
	workers[0].emit({ type: "init-complete" });
	service.cancel();
	await expect(run).rejects.toMatchObject({ name: "AbortError" });
});

test("worker loading and execution failures reject and permit a fresh retry", async () => {
	const { service, workers } = setup();
	const first = service.transcribe({ audioData: new Float32Array(100) });
	workers[0].emit({ type: "init-error", error: "download failed" });
	await expect(first).rejects.toThrow("download failed");
	const second = service.transcribe({ audioData: new Float32Array(100) });
	workers[1].dispatchEvent(
		Object.assign(new Event("error"), { message: "worker crashed" }),
	);
	await expect(second).rejects.toThrow("worker crashed");
	expect(workers[1].terminated).toBe(true);
});
