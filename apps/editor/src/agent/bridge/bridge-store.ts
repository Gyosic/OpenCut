import { create } from "zustand";
import {
	type AgentActivityEntry,
	describeActivity,
	MAX_ACTIVITY,
} from "./activity";
import type { AgentBridgeState } from "./client";
import type { BridgeRequest, BridgeResultBody } from "./protocol";

interface AgentBridgeStore {
	connection: AgentBridgeState;
	lastClientName: string | null;
	activity: AgentActivityEntry[];
	/** Bumped to make AgentBridge open a fresh connection ("Use this tab"). */
	connectToken: number;
	setConnection: (connection: AgentBridgeState) => void;
	recordActivity: (entry: {
		request: BridgeRequest;
		result: BridgeResultBody["result"];
	}) => void;
	reconnect: () => void;
}

let nextId = 1;

export const useAgentBridgeStore = create<AgentBridgeStore>((set) => ({
	connection: "closed",
	lastClientName: null,
	activity: [],
	connectToken: 0,
	setConnection: (connection) => set({ connection }),
	recordActivity: ({ request, result }) =>
		set((state) => ({
			...(request.clientName ? { lastClientName: request.clientName } : {}),
			activity: [
				{
					id: nextId++,
					at: Date.now(),
					...describeActivity({ request, result }),
				},
				...state.activity,
			].slice(0, MAX_ACTIVITY),
		})),
	reconnect: () => set((state) => ({ connectToken: state.connectToken + 1 })),
}));
