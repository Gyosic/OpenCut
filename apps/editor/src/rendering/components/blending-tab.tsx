import { useEditor } from "@/editor/use-editor";
import { clamp } from "@/utils/math";
import { NumberField } from "@/components/ui/number-field";
import { OcCheckerboardIcon } from "@/components/icons";
import { Fragment, useRef } from "react";
import { useMenuPreview } from "@/editor/use-menu-preview";
import {
	Section,
	SectionContent,
	SectionField,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { BlendMode } from "@/rendering";
import type { ElementType } from "@/timeline";
import type { ElementAnimations } from "@/animation/types";
import { HugeiconsIcon } from "@hugeicons/react";
import { RainDropIcon } from "@hugeicons/core-free-icons";
import { KeyframeToggle } from "@/components/editor/panels/properties/components/keyframe-toggle";
import { useKeyframedNumberProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-number-property";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { resolveOpacityAtTime } from "@/animation/values";
import { DEFAULTS } from "@/timeline/defaults";
import { isPropertyAtDefault } from "./transform-tab";
import type { MediaTime } from "@/wasm";
import { useI18n } from "@/i18n/provider";
import type { MessageKey } from "@/i18n/messages";

type BlendingElement = {
	id: string;
	opacity: number;
	type: ElementType;
	blendMode?: BlendMode;
	startTime: MediaTime;
	duration: MediaTime;
	animations?: ElementAnimations;
};

const BLEND_MODE_GROUPS: { value: BlendMode; label: MessageKey }[][] = [
	[{ value: "normal", label: "blendNormal" }],
	[
		{ value: "darken", label: "blendDarken" },
		{ value: "multiply", label: "blendMultiply" },
		{ value: "color-burn", label: "blendColorBurn" },
	],
	[
		{ value: "lighten", label: "blendLighten" },
		{ value: "screen", label: "blendScreen" },
		{ value: "plus-lighter", label: "blendPlusLighter" },
		{ value: "color-dodge", label: "blendColorDodge" },
	],
	[
		{ value: "overlay", label: "blendOverlay" },
		{ value: "soft-light", label: "blendSoftLight" },
		{ value: "hard-light", label: "blendHardLight" },
	],
	[
		{ value: "difference", label: "blendDifference" },
		{ value: "exclusion", label: "blendExclusion" },
	],
	[
		{ value: "hue", label: "blendHue" },
		{ value: "saturation", label: "blendSaturation" },
		{ value: "color", label: "blendColor" },
		{ value: "luminosity", label: "blendLuminosity" },
	],
];

export function BlendingTab({
	element,
	trackId,
}: {
	element: BlendingElement;
	trackId: string;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const isPreviewActive = useEditor((e) => e.timeline.isPreviewActive());
	const blendMode = element.blendMode ?? DEFAULTS.element.blendMode;
	const committedBlendModeRef = useRef(blendMode);
	if (!isPreviewActive) {
		committedBlendModeRef.current = blendMode;
	}

	const {
		onPointerLeave,
		onOpenChange: handleBlendModeOpenChange,
		markCommitted,
	} = useMenuPreview();

	const previewBlendMode = ({ value }: { value: BlendMode }) =>
		editor.timeline.previewElements({
			updates: [
				{ trackId, elementId: element.id, updates: { blendMode: value } },
			],
		});

	const commitBlendMode = (value: BlendMode) => {
		if (editor.timeline.isPreviewActive()) {
			editor.timeline.commitPreview();
		} else {
			editor.timeline.updateElements({
				updates: [
					{
						trackId,
						elementId: element.id,
						patch: { blendMode: value },
					},
				],
			});
		}
		markCommitted();
	};

	const { localTime, isPlayheadWithinElementRange } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
	});
	const resolvedOpacity = resolveOpacityAtTime({
		baseOpacity: element.opacity,
		animations: element.animations,
		localTime,
	});

	const opacity = useKeyframedNumberProperty({
		trackId,
		elementId: element.id,
		animations: element.animations,
		propertyPath: "opacity",
		localTime,
		isPlayheadWithinElementRange,
		displayValue: Math.round(resolvedOpacity * 100).toString(),
		parse: (input) => {
			const parsed = parseFloat(input);
			if (Number.isNaN(parsed)) return null;
			return clamp({ value: parsed, min: 0, max: 100 }) / 100;
		},
		valueAtPlayhead: resolvedOpacity,
		step: 0.01,
		buildBaseUpdates: ({ value }) => ({ opacity: value }),
	});

	return (
		<Section collapsible sectionKey={`${element.id}:blending`}>
			<SectionHeader>
				<SectionTitle>{t("blending")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<div className="flex items-start gap-2">
					<SectionField
						label={t("opacity")}
						className="w-1/2"
						beforeLabel={
							<KeyframeToggle
								isActive={opacity.isKeyframedAtTime}
								isDisabled={!isPlayheadWithinElementRange}
								title={t("kfOpacity")}
								onToggle={opacity.toggleKeyframe}
							/>
						}
					>
						<NumberField
							className="w-full"
							icon={
								<OcCheckerboardIcon className="size-3.5 text-muted-foreground" />
							}
							value={opacity.displayValue}
							min={0}
							max={100}
							onFocus={opacity.onFocus}
							onChange={opacity.onChange}
							onBlur={opacity.onBlur}
							onScrub={opacity.scrubTo}
							onScrubEnd={opacity.commitScrub}
							onReset={() =>
								opacity.commitValue({ value: DEFAULTS.element.opacity })
							}
							isDefault={isPropertyAtDefault({
								hasAnimatedKeyframes: opacity.hasAnimatedKeyframes,
								isPlayheadWithinElementRange,
								resolvedValue: resolvedOpacity,
								staticValue: element.opacity,
								defaultValue: DEFAULTS.element.opacity,
							})}
							dragSensitivity="slow"
						/>
					</SectionField>
					<SectionField label={t("blendMode")} className="w-1/2">
						<Select
							value={committedBlendModeRef.current}
							onOpenChange={handleBlendModeOpenChange}
							onValueChange={commitBlendMode}
						>
							<SelectTrigger
								icon={<HugeiconsIcon icon={RainDropIcon} />}
								className="w-full"
							>
								<SelectValue placeholder={t("selectBlendMode")} />
							</SelectTrigger>
							<SelectContent className="w-36" onPointerLeave={onPointerLeave}>
								{BLEND_MODE_GROUPS.map((group, groupIndex) => (
									<Fragment key={group[0]?.value ?? `group-${groupIndex}`}>
										{group.map((option) => (
											<SelectItem
												key={option.value}
												value={option.value}
												onPointerEnter={() =>
													previewBlendMode({ value: option.value })
												}
											>
												{t(option.label)}
											</SelectItem>
										))}
										{groupIndex < BLEND_MODE_GROUPS.length - 1 ? (
											<SelectSeparator />
										) : null}
									</Fragment>
								))}
							</SelectContent>
						</Select>
					</SectionField>
				</div>
			</SectionContent>
		</Section>
	);
}
