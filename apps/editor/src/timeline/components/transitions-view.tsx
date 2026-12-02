"use client";

import { toast } from "sonner";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { TimelineElement, TransitionType } from "@/timeline";
import {
	canHaveTransition,
	DEFAULT_TRANSITION_SECONDS,
} from "@/timeline/transitions";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { TRANSITION_LABELS } from "./transition-section";

const PREVIEWS: Record<TransitionType, string> = {
	crossfade:
		"linear-gradient(90deg, #2563eb 0%, #2563eb 25%, #f97316 75%, #f97316 100%)",
	dip: "linear-gradient(90deg, #2563eb 0%, #000 45%, #000 55%, #f97316 100%)",
};

/** Transitions panel (T4.4): apply a transition into the selected clips. */
export function TransitionsView() {
	const editor = useEditor();
	const { t } = useI18n();

	const apply = (type: TransitionType) => {
		const targets = editor.timeline
			.getElementsWithTracks({
				elements: editor.selection.getSelectedElements(),
			})
			.filter(({ element }) => canHaveTransition(element));
		if (targets.length === 0) {
			toast.error(t("transitionNeedsClip"));
			return;
		}
		editor.timeline.updateElements({
			updates: targets.map(({ track, element }) => ({
				trackId: track.id,
				elementId: element.id,
				patch: {
					transitionIn: {
						type,
						duration: mediaTimeFromSeconds({
							seconds: Math.min(
								DEFAULT_TRANSITION_SECONDS,
								element.duration / TICKS_PER_SECOND,
							),
						}),
					},
				} as Partial<TimelineElement>,
			})),
		});
	};

	return (
		<PanelView title={t("transitions")}>
			<p className="text-muted-foreground mb-3 text-xs">
				{t("transitionsHint")}
			</p>
			<div className="grid grid-cols-2 gap-2">
				{(["crossfade", "dip"] as const).map((type) => (
					<div key={type} className="flex flex-col gap-1.5">
						<div
							className="aspect-video w-full rounded-sm"
							style={{ background: PREVIEWS[type] }}
						/>
						<Button variant="secondary" size="sm" onClick={() => apply(type)}>
							{t(TRANSITION_LABELS[type])}
						</Button>
					</div>
				))}
			</div>
		</PanelView>
	);
}
