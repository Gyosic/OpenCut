/**
 * Arguments for registering the OpenCut MCP server with Claude Code
 * (`claude mcp add`). Absolute paths so it works from any directory and
 * without relying on PATH.
 */
export type ClaudeMcpScope = "user" | "local" | "project";

export function claudeMcpAddArgs({
	bunPath,
	scriptPath,
	scope,
	url,
}: {
	bunPath: string;
	scriptPath: string;
	scope: ClaudeMcpScope;
	url?: string;
}): string[] {
	return [
		"mcp",
		"add",
		"--scope",
		scope,
		...(url ? ["-e", `OPENCUT_URL=${url}`] : []),
		"opencut",
		"--",
		bunPath,
		scriptPath,
	];
}

export function claudeMcpRemoveArgs({
	scope,
}: {
	scope: ClaudeMcpScope;
}): string[] {
	return ["mcp", "remove", "opencut", "--scope", scope];
}
