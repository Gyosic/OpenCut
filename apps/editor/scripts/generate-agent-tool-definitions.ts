/**
 * Regenerates src/agent/mcp/tool-definitions.generated.json from the agent
 * tool registry, so the MCP process can list tools without loading editor
 * code. Run: bun run agent:tools. A test fails when the file is stale.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDefaultAgentToolRegistry } from "@/agent";

const target = join(
	import.meta.dir,
	"../src/agent/mcp/tool-definitions.generated.json",
);
const definitions = createDefaultAgentToolRegistry().definitions();
writeFileSync(target, `${JSON.stringify(definitions, null, "\t")}\n`);
console.log(`wrote ${definitions.length} tool definitions to ${target}`);
