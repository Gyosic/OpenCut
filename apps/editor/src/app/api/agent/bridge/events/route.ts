import { getBridgeHub } from "@/agent/bridge/hub";
import { isLoopbackSameOriginRequest } from "@/agent/llm/server/guard";

export const dynamic = "force-dynamic";

const PING_MS = 15_000;

/** SSE stream that delivers MCP tool calls to the open editor tab. */
export function GET(request: Request) {
	if (!isLoopbackSameOriginRequest({ request })) {
		return new Response("Forbidden", { status: 403 });
	}

	const encoder = new TextEncoder();
	let cleanup = () => {};

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			let closed = false;
			const write = (chunk: string) => {
				if (!closed) controller.enqueue(encoder.encode(chunk));
			};
			const connection = getBridgeHub().connect({
				send: (event, data) =>
					write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
				close: () => cleanup(),
			});
			const ping = setInterval(() => write(": ping\n\n"), PING_MS);

			cleanup = () => {
				if (closed) return;
				closed = true;
				clearInterval(ping);
				connection.disconnect();
				try {
					controller.close();
				} catch {
					// Already closed by the client.
				}
			};
			request.signal.addEventListener("abort", () => cleanup());
		},
		cancel() {
			cleanup();
		},
	});

	return new Response(stream, {
		headers: {
			"content-type": "text/event-stream; charset=utf-8",
			"cache-control": "no-cache, no-transform",
			connection: "keep-alive",
			"x-accel-buffering": "no",
		},
	});
}
