import type { EditorCore } from "@/core";
import type { AgentToolRegistry } from "../registry";
import type {
	BridgeCallEvent,
	BridgeHelloEvent,
	BridgeRequest,
	BridgeResultBody,
} from "./protocol";

/**
 * Run one relayed request against the editor. Every path goes through the
 * registry: zod validation, one transaction per tool call (or per batch) and
 * structured errors. Never throws.
 */
export function handleBridgeRequest({
	editor,
	registry,
	request,
}: {
	editor: EditorCore;
	registry: AgentToolRegistry;
	request: BridgeRequest;
}): BridgeResultBody["result"] {
	try {
		if (request.type === "batch") {
			return registry.executeEditBatch({
				editor,
				label: request.label,
				calls: request.calls,
				expectedRevision: request.expectedRevision,
			}) as unknown as BridgeResultBody["result"];
		}
		return registry.execute({
			editor,
			call: { name: request.name, input: request.input },
			expectedRevision: request.expectedRevision,
		}) as unknown as BridgeResultBody["result"];
	} catch (error) {
		return {
			ok: false,
			error: {
				code: "INTERNAL",
				message: error instanceof Error ? error.message : String(error),
			},
		};
	}
}

export type AgentBridgeState =
	| "connecting"
	| "connected"
	| "superseded"
	| "closed";

/**
 * Connect this editor tab to the local MCP bridge. Calls are handled one at a
 * time in arrival order (EventSource dispatches events sequentially and the
 * registry is synchronous). EventSource reconnects on its own after a drop.
 */
export function startAgentBridge({
	editor,
	registry,
	baseUrl = "",
	onState,
	onActivity,
}: {
	editor: EditorCore;
	registry: AgentToolRegistry;
	baseUrl?: string;
	onState?: (state: AgentBridgeState) => void;
	onActivity?: (entry: {
		request: BridgeRequest;
		result: BridgeResultBody["result"];
	}) => void;
}): () => void {
	const source = new EventSource(`${baseUrl}/api/agent/bridge/events`);
	let connectionId: string | null = null;
	onState?.("connecting");

	source.addEventListener("hello", (event) => {
		connectionId = (
			JSON.parse((event as MessageEvent).data) as BridgeHelloEvent
		).connectionId;
		onState?.("connected");
	});

	source.addEventListener("call", (event) => {
		const { callId, request } = JSON.parse(
			(event as MessageEvent).data,
		) as BridgeCallEvent;
		const result = handleBridgeRequest({ editor, registry, request });
		onActivity?.({ request, result });
		if (!connectionId) return;
		const body: BridgeResultBody = { connectionId, callId, result };
		void fetch(`${baseUrl}/api/agent/bridge/result`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}).catch(() => {
			// The MCP side times out and reports the failure.
		});
	});

	source.addEventListener("superseded", () => {
		source.close();
		onState?.("superseded");
	});

	source.addEventListener("error", () => {
		if (source.readyState === EventSource.CLOSED) {
			onState?.("closed");
		} else {
			onState?.("connecting");
		}
	});

	return () => {
		source.close();
	};
}
