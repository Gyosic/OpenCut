"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import {
	Section,
	SectionContent,
	SectionField,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { MessageKey } from "@/i18n/messages";
import type {
	ImageElement,
	TransitionIn,
	TransitionType,
	VideoElement,
} from "@/timeline";
import {
	DEFAULT_TRANSITION_SECONDS,
	MAX_TRANSITION_SECONDS,
} from "@/timeline/transitions";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";

export const TRANSITION_LABELS: Record<TransitionType, MessageKey> = {
	crossfade: "transitionCrossfade",
	dip: "transitionDip",
};

/** Transition into a video/image clip from the clip before it (T4.4). */
export function TransitionSection({
	element,
	trackId,
}: {
	element: VideoElement | ImageElement;
	trackId: string;
}) {
	const editor = useEditor();
	const { t } = useI18n();
	const transition = element.transitionIn;
	const seconds = transition
		? transition.duration / TICKS_PER_SECOND
		: DEFAULT_TRANSITION_SECONDS;
	const [draft, setDraft] = useState(String(seconds));
	useEffect(() => setDraft(String(Math.round(seconds * 100) / 100)), [seconds]);

	const update = (next: TransitionIn | undefined) =>
		editor.timeline.updateElements({
			updates: [
				{ trackId, elementId: element.id, patch: { transitionIn: next } },
			],
		});

	const commitDuration = () => {
		const parsed = Number.parseFloat(draft);
		if (!transition || !Number.isFinite(parsed) || parsed <= 0) {
			setDraft(String(Math.round(seconds * 100) / 100));
			return;
		}
		const clipSeconds = element.duration / TICKS_PER_SECOND;
		const value = Math.min(parsed, MAX_TRANSITION_SECONDS, clipSeconds);
		const duration = mediaTimeFromSeconds({ seconds: value });
		if (duration === transition.duration) {
			setDraft(String(Math.round(seconds * 100) / 100));
			return;
		}
		update({ ...transition, duration });
	};

	return (
		<Section collapsible sectionKey={`${element.id}:transition`}>
			<SectionHeader>
				<SectionTitle>{t("transitionIn")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<div className="flex items-start gap-2">
					<SectionField label={t("transitionType")} className="w-1/2">
						<select
							aria-label={t("transitionType")}
							className="border-input bg-background h-8 w-full rounded-md border px-2 text-sm"
							value={transition?.type ?? "none"}
							onChange={(event) => {
								const value = event.target.value;
								if (value === "none") {
									update(undefined);
									return;
								}
								update({
									type: value as TransitionType,
									duration:
										transition?.duration ??
										mediaTimeFromSeconds({
											seconds: Math.min(
												DEFAULT_TRANSITION_SECONDS,
												element.duration / TICKS_PER_SECOND,
											),
										}),
								});
							}}
						>
							<option value="none">{t("transitionNone")}</option>
							<option value="crossfade">{t("transitionCrossfade")}</option>
							<option value="dip">{t("transitionDip")}</option>
						</select>
					</SectionField>
					<SectionField label={t("transitionDuration")} className="w-1/2">
						<div className="flex items-center gap-2">
							<Input
								type="number"
								min={0.05}
								max={MAX_TRANSITION_SECONDS}
								step={0.1}
								value={draft}
								disabled={!transition}
								aria-label={t("transitionDuration")}
								onChange={(event) => setDraft(event.target.value)}
								onBlur={commitDuration}
								onKeyDown={(event) => {
									if (event.key === "Enter") commitDuration();
								}}
							/>
							<span className="text-muted-foreground text-xs">s</span>
						</div>
					</SectionField>
				</div>
			</SectionContent>
		</Section>
	);
}
