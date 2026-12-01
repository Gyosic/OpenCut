import { AgentToolRegistry } from "./registry";
import { DEFAULT_AGENT_TOOLS } from "./tools";

export { AgentNoChange, AgentToolError, type AgentErrorCode } from "./errors";
export { AgentToolRegistry, type AgentEditBatchResult } from "./registry";
export {
	AgentTransactionCommand,
	type AgentTransactionScope,
} from "./transaction";
export { DEFAULT_AGENT_TOOLS } from "./tools";
export type * from "./types";

/** Registry with every built-in editing tool. */
export function createDefaultAgentToolRegistry(): AgentToolRegistry {
	return new AgentToolRegistry(DEFAULT_AGENT_TOOLS);
}
