import type { AnyAgentTool } from "../types";
import {
	addTextTool,
	deleteClipsTool,
	moveClipTool,
	removeTimeRangeTool,
	removeTrackTool,
	setClipPropertiesTool,
	setClipSpeedTool,
	splitAtTimeTool,
	splitClipTool,
	updateTextTool,
} from "./edit";
import {
	getCurrentPlayheadTool,
	getMediaAssetsTool,
	getProjectStateTool,
	getSelectedClipsTool,
	getTimelineTool,
	redoTool,
	undoTool,
} from "./read";

export const DEFAULT_AGENT_TOOLS: AnyAgentTool[] = [
	getProjectStateTool,
	getTimelineTool,
	getMediaAssetsTool,
	getSelectedClipsTool,
	getCurrentPlayheadTool,
	splitClipTool,
	splitAtTimeTool,
	deleteClipsTool,
	removeTimeRangeTool,
	moveClipTool,
	setClipSpeedTool,
	setClipPropertiesTool,
	addTextTool,
	updateTextTool,
	removeTrackTool,
	undoTool,
	redoTool,
];

export * from "./edit";
export * from "./read";
