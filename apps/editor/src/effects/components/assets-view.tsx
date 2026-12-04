"use client";

import { useEffect, useRef, useCallback } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { toast } from "sonner";
import {
	effectsRegistry,
	EFFECT_TARGET_ELEMENT_TYPES,
	isClipOnlyEffect,
} from "@/effects";
import { BatchCommand } from "@/commands/batch-command";
import { AddClipEffectCommand } from "@/commands/timeline/element/effects";
import { useI18n } from "@/i18n/provider";
import { isVisualElement } from "@/timeline/element-utils";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import { useEditor } from "@/editor/use-editor";
import { buildEffectElement } from "@/timeline/element-utils";
import type { EffectDefinition } from "@/effects/types";

export function EffectsView() {
	const effects = effectsRegistry.getAll();

	return (
		<PanelView title="Effects">
			<EffectsGrid effects={effects} />
		</PanelView>
	);
}

function EffectsGrid({ effects }: { effects: EffectDefinition[] }) {
	return (
		<div
			className="grid gap-2"
			style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}
		>
			{effects.map((effect) => (
				<EffectItem key={effect.type} effect={effect} />
			))}
		</div>
	);
}

function EffectPreviewCanvas({ effectType }: { effectType: string }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const render = () => {
			if (canvasRef.current) {
				effectPreviewService.renderPreview({
					effectType,
					params: {},
					targetCanvas: canvasRef.current,
				});
			}
		};

		render();
		return effectPreviewService.onPreviewImageReady({ callback: render });
	}, [effectType]);

	return <canvas ref={canvasRef} className="size-full" />;
}

function EffectItem({ effect }: { effect: EffectDefinition }) {
	const editor = useEditor();

	const { t } = useI18n();

	const handleAddToTimeline = useCallback(() => {
		if (isClipOnlyEffect({ definition: effect })) {
			// Canvas effects change a clip's own pixels: apply them to the
			// selected visual clips in one undo step (D-029).
			const targets = editor.timeline
				.getElementsWithTracks({
					elements: editor.selection.getSelectedElements(),
				})
				.filter(({ element }) => isVisualElement(element));
			if (targets.length === 0) {
				toast.error(t("effectNeedsClip"));
				return;
			}
			editor.command.execute({
				command: new BatchCommand(
					targets.map(
						({ track, element }) =>
							new AddClipEffectCommand({
								trackId: track.id,
								elementId: element.id,
								effectType: effect.type,
							}),
					),
				),
			});
			return;
		}
		const currentTime = editor.playback.getCurrentTime();
		const element = buildEffectElement({
			effectType: effect.type,
			startTime: currentTime,
		});

		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect" },
			element,
		});
	}, [editor, effect, t]);

	const preview = <EffectPreviewCanvas effectType={effect.type} />;

	return (
		<DraggableItem
			name={effect.name}
			preview={preview}
			dragData={{
				id: effect.type,
				name: effect.name,
				type: "effect",
				effectType: effect.type,
				targetElementTypes: EFFECT_TARGET_ELEMENT_TYPES,
			}}
			onAddToTimeline={handleAddToTimeline}
			aspectRatio={1}
			isRounded
			variant="card"
			containerClassName="w-full"
		/>
	);
}
