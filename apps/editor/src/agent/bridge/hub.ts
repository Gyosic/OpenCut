import type {
	BridgeCallEvent,
	BridgeCallResponse,
	BridgeHelloEvent,
	BridgeRequest,
	BridgeResultBody,
	BridgeStatus,
} from "./protocol";

type SendEvent = (
	event: "hello" | "call" | "superseded",
	data: unknown,
) => void;

interface Connection {
	id: string;
	send: SendEvent;
	close: () => void;
}

interface Pending {
	connectionId: string;
	resolve: (response: BridgeCallResponse) => void;
	timer: ReturnType<typeof setTimeout>;
}

export const DEFAULT_CALL_TIMEOUT_MS = 30_000;

/**
 * In-process relay between MCP calls and the single connected editor tab.
 * The newest tab wins; an older tab is told it was superseded. Calls never
 * queue while no tab is connected: they fail fast with NO_EDITOR.
 */
export class BridgeHub {
	private connection: Connection | null = null;
	private readonly pending = new Map<string, Pending>();
	private readonly newId: () => string;

	constructor({
		newId = () => crypto.randomUUID(),
	}: { newId?: () => string } = {}) {
		this.newId = newId;
	}

	connect({ send, close }: { send: SendEvent; close: () => void }): {
		connectionId: string;
		disconnect: () => void;
	} {
		const previous = this.connection;
		if (previous) {
			this.dropConnection({
				connectionId: previous.id,
				message: "Another editor tab took over the AI bridge",
			});
			try {
				previous.send("superseded", {});
				previous.close();
			} catch {
				// The old stream may already be gone.
			}
		}

		const connection: Connection = { id: this.newId(), send, close };
		this.connection = connection;
		const hello: BridgeHelloEvent = { connectionId: connection.id };
		send("hello", hello);

		return {
			connectionId: connection.id,
			disconnect: () => {
				if (this.connection?.id === connection.id) this.connection = null;
				this.dropConnection({
					connectionId: connection.id,
					message: "The editor tab disconnected before answering",
				});
			},
		};
	}

	dispatch({
		request,
		timeoutMs = DEFAULT_CALL_TIMEOUT_MS,
	}: {
		request: BridgeRequest;
		timeoutMs?: number;
	}): Promise<BridgeCallResponse> {
		const connection = this.connection;
		if (!connection) {
			return Promise.resolve({
				delivered: false,
				error: {
					code: "NO_EDITOR",
					message:
						"No editor is open. Open a project in the OpenCut editor in the browser and try again.",
				},
			});
		}

		const callId = this.newId();
		return new Promise<BridgeCallResponse>((resolve) => {
			const timer = setTimeout(() => {
				this.pending.delete(callId);
				resolve({
					delivered: false,
					error: {
						code: "TIMEOUT",
						message: `The editor did not answer within ${Math.round(timeoutMs / 1000)}s`,
					},
				});
			}, timeoutMs);
			this.pending.set(callId, { connectionId: connection.id, resolve, timer });

			const event: BridgeCallEvent = { callId, request };
			try {
				connection.send("call", event);
			} catch {
				this.settle({
					callId,
					response: {
						delivered: false,
						error: {
							code: "EDITOR_DISCONNECTED",
							message: "Could not reach the editor tab",
						},
					},
				});
			}
		});
	}

	/** Returns false when the call is unknown or belongs to another tab. */
	resolveCall({ connectionId, callId, result }: BridgeResultBody): boolean {
		const entry = this.pending.get(callId);
		if (!entry || entry.connectionId !== connectionId) return false;
		this.settle({ callId, response: { delivered: true, result } });
		return true;
	}

	status(): BridgeStatus {
		return {
			editorConnected: this.connection !== null,
			pendingCalls: this.pending.size,
		};
	}

	private settle({
		callId,
		response,
	}: {
		callId: string;
		response: BridgeCallResponse;
	}) {
		const entry = this.pending.get(callId);
		if (!entry) return;
		clearTimeout(entry.timer);
		this.pending.delete(callId);
		entry.resolve(response);
	}

	private dropConnection({
		connectionId,
		message,
	}: {
		connectionId: string;
		message: string;
	}) {
		for (const [callId, entry] of this.pending) {
			if (entry.connectionId !== connectionId) continue;
			this.settle({
				callId,
				response: {
					delivered: false,
					error: { code: "EDITOR_DISCONNECTED", message },
				},
			});
		}
	}
}

const HUB_KEY = Symbol.for("opencut.agent.bridgeHub");

/**
 * Process-wide hub. Next may bundle each route separately, so a module-level
 * singleton would not be shared; globalThis is.
 */
export function getBridgeHub(): BridgeHub {
	const store = globalThis as typeof globalThis & { [HUB_KEY]?: BridgeHub };
	store[HUB_KEY] ??= new BridgeHub();
	return store[HUB_KEY];
}
