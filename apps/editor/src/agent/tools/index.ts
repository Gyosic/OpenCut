import type { AnyAgentTool } from "../types";
import {
	detectScenesTool,
	getSceneJobTool,
	getSceneFramesTool,
	cancelSceneJobTool,
	splitAtScenesTool,
} from "./scenes";
import {
	deleteVisualDescriptionsTool,
	getVisualDescriptionsTool,
	insertDescriptionCaptionsTool,
	saveVisualDescriptionsTool,
} from "./descriptions";
import {
	cancelEditSuggestionsTool,
	findEditSuggestionsTool,
	getEditSuggestionsTool,
} from "./suggestions";
import {
	applyStylePresetTool,
	deleteStylePresetTool,
	listStylePresetsTool,
	saveStylePresetTool,
} from "./presets";
import { createShortTool, getShortJobTool, makeShortFormatTool } from "./shorts";
import {
	cancelDuckingJobTool,
	cancelLoudnessJobTool,
	duckMusicTool,
	getDuckingJobTool,
	getLoudnessJobTool,
	normalizeLoudnessTool,
} from "./audio";
import { applyEffectTool, removeEffectTool } from "./effects";
import { addGraphicTool, updateGraphicTool } from "./graphics";
import {
	cancelNarrationJobTool,
	generateNarrationTool,
	getNarrationJobTool,
} from "./narration";
import { addSoundEffectTool, listSoundEffectsTool } from "./sounds";
import {
	applyTrackedMosaicTool,
	cancelTrackingJobTool,
	getTrackingJobTool,
	trackObjectsTool,
} from "./tracking";
import { setTransitionTool } from "./transitions";
import {
	transcribeMediaTool,
	generateSubtitlesTool,
	getTranscriptionJobTool,
	getTranscriptTool,
	cancelTranscriptionJobTool,
} from "./transcription";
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
	detectScenesTool,
	getSceneJobTool,
	getSceneFramesTool,
	cancelSceneJobTool,
	splitAtScenesTool,
	saveVisualDescriptionsTool,
	getVisualDescriptionsTool,
	insertDescriptionCaptionsTool,
	deleteVisualDescriptionsTool,
	findEditSuggestionsTool,
	getEditSuggestionsTool,
	cancelEditSuggestionsTool,
	listStylePresetsTool,
	saveStylePresetTool,
	applyStylePresetTool,
	deleteStylePresetTool,
	makeShortFormatTool,
	createShortTool,
	getShortJobTool,
	transcribeMediaTool,
	generateSubtitlesTool,
	getTranscriptionJobTool,
	getTranscriptTool,
	cancelTranscriptionJobTool,
	normalizeLoudnessTool,
	getLoudnessJobTool,
	cancelLoudnessJobTool,
	duckMusicTool,
	getDuckingJobTool,
	cancelDuckingJobTool,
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
	addGraphicTool,
	updateGraphicTool,
	applyEffectTool,
	removeEffectTool,
	setTransitionTool,
	listSoundEffectsTool,
	addSoundEffectTool,
	generateNarrationTool,
	getNarrationJobTool,
	cancelNarrationJobTool,
	trackObjectsTool,
	getTrackingJobTool,
	cancelTrackingJobTool,
	applyTrackedMosaicTool,
	removeTrackTool,
	undoTool,
	redoTool,
];

export * from "./edit";
export * from "./read";
