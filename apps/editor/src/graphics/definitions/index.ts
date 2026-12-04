import { graphicsRegistry } from "../registry";
import { arrowGraphicDefinition } from "./arrow";
import { ellipseGraphicDefinition } from "./ellipse";
import { freehandGraphicDefinition } from "./freehand";
import { polygonGraphicDefinition } from "./polygon";
import { rectangleGraphicDefinition } from "./rectangle";
import { speechBubbleGraphicDefinition } from "./speech-bubble";
import { starGraphicDefinition } from "./star";

const defaultGraphicDefinitions = [
	rectangleGraphicDefinition,
	ellipseGraphicDefinition,
	polygonGraphicDefinition,
	starGraphicDefinition,
	arrowGraphicDefinition,
	speechBubbleGraphicDefinition,
	freehandGraphicDefinition,
];

export function registerDefaultGraphics(): void {
	for (const definition of defaultGraphicDefinitions) {
		if (graphicsRegistry.has(definition.id)) {
			continue;
		}
		graphicsRegistry.register(definition.id, definition);
	}
}

export {
	arrowGraphicDefinition,
	ellipseGraphicDefinition,
	freehandGraphicDefinition,
	polygonGraphicDefinition,
	rectangleGraphicDefinition,
	speechBubbleGraphicDefinition,
	starGraphicDefinition,
};
export { STROKE_ALIGN_PARAM } from "./shared";
