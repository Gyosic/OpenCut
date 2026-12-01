import { existsSync } from "node:fs";
import { join } from "node:path";
import { findBun, findClaudeCli } from "./claude-cli";

/** Everything the CLI chat needs on this machine, or null if unavailable. */
export function resolveCliSetup({
	env = process.env,
	cwd = process.cwd(),
}: {
	env?: NodeJS.ProcessEnv;
	cwd?: string;
} = {}): { claudePath: string; bunPath: string; scriptPath: string } | null {
	const claudePath = findClaudeCli({ env });
	const bunPath = findBun({ env });
	const scriptPath = join(cwd, "scripts", "opencut-mcp.ts");
	if (!claudePath || !bunPath || !existsSync(scriptPath)) return null;
	return { claudePath, bunPath, scriptPath };
}
