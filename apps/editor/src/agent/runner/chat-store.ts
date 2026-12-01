import { create } from "zustand";
import { EditorCore } from "@/core";
import { createDefaultAgentToolRegistry } from "@/agent";
import { useAgentBridgeStore } from "@/agent/bridge/bridge-store";
import type { AgentMessage } from "../llm/types";
import { createHttpModelCaller } from "./http-model";
import {
	type AgentRunErrorCode,
	type AgentRunStatus,
	type CallModel,
	runAgent,
	trimHistory,
} from "./runner";

/** Leaves room under the server's 400-message limit for one more run. */
export const MAX_HISTORY_MESSAGES = 200;

export type ChatEntry =
	| { id: number; kind: "user" | "assistant"; text: string }
	| {
			id: number;
			kind: "tool";
			name: string;
			ok: boolean;
			changed: boolean;
			errorCode?: string;
	  }
	| {
			id: number;
			kind: "status";
			status: Exclude<AgentRunStatus, "completed">;
			error?: { code: AgentRunErrorCode; message: string };
	  };

type NewChatEntry = ChatEntry extends infer Entry
	? Entry extends ChatEntry
		? Omit<Entry, "id">
		: never
	: never;

interface AgentChatState {
	projectId: string | null;
	/** Conversation sent to the model (provider format). */
	messages: AgentMessage[];
	/** What the panel shows. */
	entries: ChatEntry[];
	running: boolean;
	controller: AbortController | null;
	/** Injected in tests; defaults to the local server proxy. */
	callModel: CallModel;
	send: (text: string) => Promise<void>;
	stop: () => void;
	/** Start a new conversation, cancelling any run. */
	reset: (projectId?: string | null) => void;
}

let nextId = 1;
const registry = createDefaultAgentToolRegistry();

/**
 * Built-in AI chat (T2.8): one conversation per open project, kept for the
 * session only. Runs `runAgent` in the browser; edits go through the same
 * registry and command history as manual edits and MCP.
 */
export const useAgentChatStore = create<AgentChatState>()((set, get) => {
	const append = (entry: NewChatEntry) =>
		set((state) => ({
			entries: [...state.entries, { ...entry, id: nextId++ } as ChatEntry],
		}));

	return {
		projectId: null,
		messages: [],
		entries: [],
		running: false,
		controller: null,
		callModel: createHttpModelCaller(),

		send: async (rawText) => {
			const text = rawText.trim();
			if (!text || get().running) return;
			const editor = EditorCore.getInstance();
			const controller = new AbortController();
			set({ running: true, controller });
			append({ kind: "user", text });

			const result = await runAgent({
				editor,
				registry,
				callModel: get().callModel,
				history: trimHistory({
					messages: get().messages,
					maxMessages: MAX_HISTORY_MESSAGES,
				}),
				userText: text,
				signal: controller.signal,
				onEvent: (event) => {
					if (get().controller !== controller) return;
					if (event.type === "assistant" && event.text) {
						append({ kind: "assistant", text: event.text });
					}
					if (event.type === "tool_result") {
						const { result: toolResult, call } = event;
						append({
							kind: "tool",
							name: call.name,
							ok: toolResult.ok,
							changed: toolResult.ok && toolResult.changed,
							errorCode: toolResult.ok ? undefined : toolResult.error.code,
						});
						useAgentBridgeStore.getState().recordActivity({
							request: { type: "tool", name: call.name, input: call.input },
							result: toolResult as never,
						});
					}
				},
			});

			// A reset (new conversation / other project) during the run wins.
			if (get().controller !== controller) return;
			set({ messages: result.messages, running: false, controller: null });
			if (result.status !== "completed") {
				append({
					kind: "status",
					status: result.status,
					...(result.error ? { error: result.error } : {}),
				});
			}
		},

		stop: () => get().controller?.abort(),

		reset: (projectId) => {
			get().controller?.abort();
			set({
				projectId: projectId === undefined ? get().projectId : projectId,
				messages: [],
				entries: [],
				running: false,
				controller: null,
			});
		},
	};
});
