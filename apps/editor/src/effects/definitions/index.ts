import { effectsRegistry } from "../registry";
import { blurEffectDefinition } from "./blur";
import { colorCorrectionEffectDefinition } from "./color-correction";
import { mosaicEffectDefinition } from "./mosaic";

const defaultEffects = [
	blurEffectDefinition,
	mosaicEffectDefinition,
	colorCorrectionEffectDefinition,
];

export function registerDefaultEffects(): void {
	for (const definition of defaultEffects) {
		if (effectsRegistry.has(definition.type)) {
			continue;
		}
		effectsRegistry.register(definition.type, definition);
	}
}
