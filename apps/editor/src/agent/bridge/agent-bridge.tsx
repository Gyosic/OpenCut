"use client";

import { useEffect } from "react";
import { EditorCore } from "@/core";
import { createDefaultAgentToolRegistry } from "@/agent";
import { startAgentBridge } from "./client";

/**
 * Connects the open editor to the local MCP bridge so an MCP client (Claude
 * Desktop, Claude Code, Codex...) can edit through the same tools. Renders
 * nothing; mounted inside EditorProvider, so a project is loaded.
 */
export function AgentBridge() {
	useEffect(() => {
		if (typeof EventSource === "undefined") return;
		return startAgentBridge({
			editor: EditorCore.getInstance(),
			registry: createDefaultAgentToolRegistry(),
		});
	}, []);
	return null;
}
