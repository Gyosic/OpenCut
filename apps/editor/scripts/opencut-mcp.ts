#!/usr/bin/env bun
/**
 * stdio MCP server for the OpenCut editor (D-012). An MCP client launches
 * this process; it forwards tool calls to the local OpenCut server, which
 * relays them to the open editor tab.
 *
 *   OPENCUT_URL  base URL of the local server (default http://localhost:3000)
 *
 * stdout carries MCP messages only; diagnostics go to stderr.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	createEditorMcpServer,
	createHttpCallEditor,
} from "../src/agent/mcp/server";

const baseUrl = (process.env.OPENCUT_URL ?? "http://localhost:3000").replace(
	/\/+$/,
	"",
);
const host = new URL(baseUrl).hostname;
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
	console.error(`OPENCUT_URL must point to this machine, got ${baseUrl}`);
	process.exit(1);
}

const server = createEditorMcpServer({
	callEditor: createHttpCallEditor({ baseUrl }),
});
await server.connect(new StdioServerTransport());
console.error(`opencut-mcp: forwarding tool calls to ${baseUrl}`);
