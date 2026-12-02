import { create } from "zustand";
import { EditorCore } from "@/core";
import { transcriptionJobs } from "@/transcription/jobs";
import { duckingJobs } from "@/media/ducking-jobs";
import { loudnessJobs } from "@/media/loudness-jobs";
import { narrationJobs } from "@/tts/narration-jobs";
import { trackingJobs } from "@/vision/tracking-jobs";
import { suggestionJobs } from "@/editing/suggestion-jobs";
import { sceneJobs } from "@/vision/scene-jobs";
import { createDefaultAgentToolRegistry } from "@/agent";
import { useAgentBridgeStore } from "@/agent/bridge/bridge-store";
import type { AgentMessage, LLMProviderId } from "../llm/types";
import type { CliChatEvent } from "../cli/protocol";
import { OPENCUT_TOOL_PREFIX } from "../cli/protocol";
import toolDefinitions from "../mcp/tool-definitions.generated.json";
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
			/** CLI mode: the call is running (no result yet). */
			pending?: boolean;
			toolUseId?: string;
	  }
	| {
			id: number;
			kind: "status";
			status: Exclude<AgentRunStatus, "completed">;
			error?: { code: AgentRunErrorCode | string; message: string };
	  };

/**
 * Who answers in the chat:
 * - "api": the browser agent loop with an API key on the local server (T2.7).
 * - "cli": the user's logged-in Claude Code CLI, i.e. their subscription,
 *   editing through the MCP bridge (D-018).
 */
export type ChatMode = "api" | "cli" | "codex";

const READ_TOOLS = new Set(
	(toolDefinitions as Array<{ name: string; kind: string }>)
		.filter((definition) => definition.kind === "read")
		.map((definition) => definition.name),
);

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
	mode: ChatMode;
	provider?: LLMProviderId;
	model: string;
	actualModel: string | null;
	setSelection: (selection: {
		mode: ChatMode;
		provider?: LLMProviderId;
		model: string;
	}) => void;
	/** CLI mode: the CLI session to resume, so the conversation continues. */
	cliSessionId: string | null;
	/** Injected in tests; defaults to the local server proxy. */
	callModel: CallModel;
	/** Injected in tests; used for the CLI endpoint. */
	fetchImpl: (input: string, init: RequestInit) => Promise<Response>;
	setMode: (mode: ChatMode) => void;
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
		mode: "api",
		cliSessionId: null,
		model: "",
		actualModel: null,
		setSelection: (selection) => {
			const state = get();
			if (
				state.running ||
				(state.mode === selection.mode &&
					state.provider === selection.provider &&
					state.model === selection.model)
			)
				return;
			state.reset();
			set({ ...selection, provider: selection.provider });
		},
		fetchImpl: (input, init) => fetch(input, init),

		setMode: (mode) => {
			if (get().running || mode === get().mode) return;
			get().reset();
			set({ mode, model: "", provider: undefined });
		},

		send: async (rawText) => {
			const text = rawText.trim();
			if (!text || get().running) return;
			const controller = new AbortController();
			set({ running: true, controller });
			append({ kind: "user", text });
			if (get().mode !== "api") {
				await sendViaCli({ text, controller });
				return;
			}
			const editor = EditorCore.getInstance();

			const result = await runAgent({
				editor,
				registry,
				callModel: async (request) => {
					const caller =
						get().provider || get().model
							? createHttpModelCaller({
									provider: get().provider,
									model: get().model || undefined,
								})
							: get().callModel;
					const turn = await caller(request);
					if (get().controller === controller) set({ actualModel: turn.model });
					return turn;
				},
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

		stop: () => {
			get().controller?.abort();
			transcriptionJobs({ editor: EditorCore.getInstance() }).cancelAll();
			loudnessJobs({ editor: EditorCore.getInstance() }).cancelAll();
			duckingJobs({ editor: EditorCore.getInstance() }).cancelAll();
			narrationJobs({ editor: EditorCore.getInstance() }).cancelAll();
			trackingJobs({ editor: EditorCore.getInstance() }).cancelAll();
			sceneJobs({ editor: EditorCore.getInstance() }).cancelAll();
			suggestionJobs({ editor: EditorCore.getInstance() }).cancelAll();
		},

		reset: (projectId) => {
			get().controller?.abort();
			transcriptionJobs({ editor: EditorCore.getInstance() }).cancelAll();
			loudnessJobs({ editor: EditorCore.getInstance() }).cancelAll();
			duckingJobs({ editor: EditorCore.getInstance() }).cancelAll();
			narrationJobs({ editor: EditorCore.getInstance() }).cancelAll();
			trackingJobs({ editor: EditorCore.getInstance() }).cancelAll();
			sceneJobs({ editor: EditorCore.getInstance() }).cancelAll();
			suggestionJobs({ editor: EditorCore.getInstance() }).cancelAll();
			set({
				projectId: projectId === undefined ? get().projectId : projectId,
				messages: [],
				entries: [],
				running: false,
				controller: null,
				cliSessionId: null,
				actualModel: null,
			});
		},
	};

	async function sendViaCli({
		text,
		controller,
	}: {
		text: string;
		controller: AbortController;
	}) {
		const current = () => get().controller === controller;
		const finish = (status?: Extract<ChatEntry, { kind: "status" }>) => {
			if (!current()) return;
			// Calls the CLI never answered (stopped, crashed) are not running anymore.
			set((state) => ({
				running: false,
				controller: null,
				entries: state.entries.map((entry) =>
					entry.kind === "tool" && entry.pending
						? { ...entry, pending: false }
						: entry,
				),
			}));
			if (status) append(status as NewChatEntry);
		};
		const handle = (event: CliChatEvent) => {
			if (!current()) return;
			switch (event.type) {
				case "session":
					set({
						cliSessionId: event.sessionId,
						actualModel: event.model ?? null,
					});
					return;
				case "text":
					append({ kind: "assistant", text: event.text });
					return;
				case "tool_use": {
					const name = event.name.startsWith(OPENCUT_TOOL_PREFIX)
						? event.name.slice(OPENCUT_TOOL_PREFIX.length)
						: event.name;
					append({
						kind: "tool",
						name,
						ok: true,
						changed: false,
						pending: true,
						toolUseId: event.id,
					});
					return;
				}
				case "tool_result":
					set((state) => ({
						entries: state.entries.map((entry) =>
							entry.kind === "tool" && entry.toolUseId === event.toolUseId
								? {
										...entry,
										pending: false,
										ok: !event.isError,
										changed: !event.isError && !READ_TOOLS.has(entry.name),
										...(event.isError ? { errorCode: "ERROR" } : {}),
									}
								: entry,
						),
					}));
					return;
				case "done":
					if (event.sessionId) set({ cliSessionId: event.sessionId });
					finish(
						event.isError
							? {
									id: 0,
									kind: "status",
									status: "error",
									error: {
										code: event.subtype ?? "CLI_FAILED",
										message: event.result ?? "",
									},
								}
							: undefined,
					);
					return;
				case "error":
					finish({
						id: 0,
						kind: "status",
						status: "error",
						error: { code: event.code, message: event.message },
					});
					return;
			}
		};

		try {
			const response = await get().fetchImpl("/api/agent/cli/turn", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					message: text,
					...(get().mode === "codex" ? { provider: "codex" } : {}),
					...(get().model ? { model: get().model } : {}),
					...(get().cliSessionId ? { sessionId: get().cliSessionId } : {}),
				}),
				signal: controller.signal,
			});
			if (!response.body) throw new Error(`HTTP ${response.status}`);
			const reader = response.body
				.pipeThrough(new TextDecoderStream())
				.getReader();
			let buffer = "";
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				buffer += value;
				let newline = buffer.indexOf("\n");
				while (newline >= 0) {
					const line = buffer.slice(0, newline).trim();
					buffer = buffer.slice(newline + 1);
					if (line) handle(JSON.parse(line) as CliChatEvent);
					newline = buffer.indexOf("\n");
				}
			}
			if (buffer.trim()) handle(JSON.parse(buffer.trim()) as CliChatEvent);
			finish();
		} catch (error) {
			if (controller.signal.aborted) {
				finish({ id: 0, kind: "status", status: "cancelled" });
				return;
			}
			finish({
				id: 0,
				kind: "status",
				status: "error",
				error: {
					code: "NETWORK",
					message: error instanceof Error ? error.message : String(error),
				},
			});
		}
	}
});
