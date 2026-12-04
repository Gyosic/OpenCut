/**
 * Registers the OpenCut MCP server with Claude Code (the `claude` CLI).
 *
 *   bun run mcp:claude            # user scope: every directory
 *   bun run mcp:claude --local    # only when claude runs in this repository
 *   bun run mcp:claude --print    # show the command, change nothing
 *   OPENCUT_URL=http://localhost:3001 bun run mcp:claude
 *
 * An existing "opencut" entry in the same scope is replaced.
 */
import { join } from "node:path";
import {
	type ClaudeMcpScope,
	claudeMcpAddArgs,
	claudeMcpRemoveArgs,
} from "../src/agent/mcp/claude-cli";

const flags = new Set(process.argv.slice(2));
const scope: ClaudeMcpScope = flags.has("--local") ? "local" : "user";
const url = process.env.OPENCUT_URL;
if (url) {
	const host = new URL(url).hostname;
	if (!["localhost", "127.0.0.1", "[::1]", "::1"].includes(host)) {
		console.error(`OPENCUT_URL must point to this machine, got ${url}`);
		process.exit(1);
	}
}

const addArgs = claudeMcpAddArgs({
	bunPath: process.execPath,
	scriptPath: join(import.meta.dir, "opencut-mcp.ts"),
	scope,
	url,
});

if (flags.has("--print")) {
	console.log(["claude", ...addArgs].join(" "));
	process.exit(0);
}

const claude = Bun.which("claude");
if (!claude) {
	console.error(
		"The claude CLI was not found on PATH. Install Claude Code first, or run with --print and register manually.",
	);
	process.exit(1);
}

// Replace an existing entry in this scope (ignore "not found").
Bun.spawnSync([claude, ...claudeMcpRemoveArgs({ scope })], {
	stdout: "ignore",
	stderr: "ignore",
});
const added = Bun.spawnSync([claude, ...addArgs], {
	stdout: "inherit",
	stderr: "inherit",
});
if (added.exitCode !== 0) process.exit(added.exitCode ?? 1);
console.log(
	`Registered "opencut" for Claude Code (${scope} scope). Check with: claude mcp list`,
);
