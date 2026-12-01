import { create } from "zustand";
import type { AgentConfigResponse } from "../llm/types";

interface ConnectionState {
	config: AgentConfigResponse | null | "error";
	authBusy: boolean;
	configError: boolean;
	setAuthBusy: (busy: boolean) => void;
	refresh: (options?: { force?: boolean }) => Promise<void>;
}

let pending: Promise<void> | null = null;

/** Account metadata is shared by the header and chat, and never persisted. */
export const useAgentConnectionStore = create<ConnectionState>((set, get) => ({
	config: null,
	authBusy: false,
	configError: false,
	setAuthBusy: (authBusy) => set({ authBusy }),
	refresh: ({ force = false } = {}) => {
		if (pending) return force ? pending.then(() => get().refresh()) : pending;
		pending = fetch("/api/agent/config", { cache: "no-store" })
			.then(async (response) => {
				if (!response.ok) throw new Error("Config request failed");
				set({ config: (await response.json()) as AgentConfigResponse, configError: false });
			})
			.catch(() => set({ config: get().config ?? "error", configError: true }))
			.finally(() => {
				pending = null;
			});
		return pending;
	},
}));
