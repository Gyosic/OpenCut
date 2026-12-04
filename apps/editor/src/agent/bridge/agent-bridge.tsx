"use client";

import { useEffect } from "react";
import { EditorCore } from "@/core";
import { createDefaultAgentToolRegistry } from "@/agent";
import { useAgentBridgeStore } from "./bridge-store";
import { startAgentBridge } from "./client";

/**
 * Connects the open editor to the local MCP bridge so an MCP client (Claude
 * Desktop, Claude Code, Codex...) can edit through the same tools. Renders
 * nothing; state goes to useAgentBridgeStore for the header indicator.
 */
export function AgentBridge() {
	const connectToken = useAgentBridgeStore((state) => state.connectToken);

	useEffect(() => {
		void connectToken; // a new token means "connect again from this tab"
		if (typeof EventSource === "undefined") return;
		const { setConnection, recordActivity } = useAgentBridgeStore.getState();
		const stop = startAgentBridge({
			editor: EditorCore.getInstance(),
			registry: createDefaultAgentToolRegistry(),
			onState: setConnection,
			onActivity: recordActivity,
		});
		return () => {
			stop();
			if (useAgentBridgeStore.getState().connection !== "superseded") {
				setConnection("closed");
			}
		};
	}, [connectToken]);

	return null;
}
