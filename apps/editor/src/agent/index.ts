import { AgentToolRegistry } from "./registry";
import { DEFAULT_AGENT_TOOLS } from "./tools";
import { createEditPlanTools } from "./plans/tools";
import { createSuggestionPlanTool } from "./tools/suggestions";

export { AgentNoChange, AgentToolError, type AgentErrorCode } from "./errors";
export { AgentToolRegistry, type AgentEditBatchResult } from "./registry";
export {
	AgentTransactionCommand,
	type AgentTransactionScope,
} from "./transaction";
export { DEFAULT_AGENT_TOOLS } from "./tools";
export type * from "./types";

/** Registry with every built-in editing tool and the edit plan tools. */
export function createDefaultAgentToolRegistry(): AgentToolRegistry {
	const registry = new AgentToolRegistry(DEFAULT_AGENT_TOOLS);
	registry.register(createEditPlanTools({ registry }));
	registry.register([createSuggestionPlanTool({ registry })]);
	return registry;
}
