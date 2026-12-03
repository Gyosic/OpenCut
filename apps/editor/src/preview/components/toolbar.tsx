"use client";

import { useI18n } from "@/i18n/provider";
import { useState, useEffect } from "react";
import { useEditor } from "@/editor/use-editor";
import { formatTimecode } from "opencut-wasm";
import { invokeAction } from "@/actions";
import { EditableTimecode } from "@/components/editable-timecode";
import { Button } from "@/components/ui/button";
import {
	FullScreenIcon,
	PauseIcon,
	PlayIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Separator } from "@/components/ui/separator";
import {
	Select,
	SelectTrigger,
	SelectContent,
	SelectItem,
	SelectSeparator,
} from "@/components/ui/select";
import { PREVIEW_ZOOM_PRESETS } from "@/preview/zoom";
import { usePreviewViewport } from "./preview-viewport";
import { GridPopover } from "./guide-popover";
import { usePreviewStore } from "@/preview/preview-store";
import { useDrawingStore } from "@/preview/drawing-store";
import { useProxies } from "@/media/proxy/use-proxies";
import type { MediaTime } from "@/wasm";

function DrawToggle() {
	const { t } = useI18n();
	const tool = useDrawingStore((state) => state.tool);
	const setTool = useDrawingStore((state) => state.setTool);
	return (
		<Button
			variant={tool ? "secondary" : "text"}
			size="sm"
			aria-pressed={tool !== null}
			onClick={() => setTool(tool ? null : "pen")}
		>
			{t("draw")}
		</Button>
	);
}

/** Shown when frames are drawn without hardware acceleration (T6.6). */
function SoftwareRenderingBadge() {
	const { t } = useI18n();
	const info = useEditor((editor) => editor.renderer.info);
	if (!info?.software || info.backend === "canvas2d") return null;
	return (
		<span
			className="text-muted-foreground rounded border px-1.5 py-0.5 text-[10px]"
			data-testid="software-rendering"
			data-backend={info.backend}
			title={t("softwareRenderingHint", {
				renderer: info.description ?? info.backend,
			})}
		>
			{t("softwareRendering")}
		</span>
	);
}

/** Proxy/Original switch, shown once any proxy exists (T6.3). */
function PreviewSourceToggle() {
	const { t } = useI18n();
	const { manager, snapshot } = useProxies();
	if (snapshot.states.size === 0) return null;
	const useProxy = snapshot.previewSource === "proxy";
	return (
		<Button
			variant={useProxy ? "secondary" : "text"}
			size="sm"
			aria-pressed={useProxy}
			title={t("previewSourceHint")}
			data-testid="preview-source"
			onClick={() =>
				manager.setPreviewSource({ source: useProxy ? "original" : "proxy" })
			}
		>
			{useProxy ? t("previewSourceProxy") : t("previewSourceOriginal")}
		</Button>
	);
}

export function PreviewToolbar({
	onToggleFullscreen,
}: {
	onToggleFullscreen: () => void;
}) {
	return (
		<div className="grid grid-cols-[1fr_auto_1fr] items-center pb-3 pt-5 px-5">
			<TimecodeDisplay />
			<PlayPauseButton />
			<div className="justify-self-end flex items-center gap-2.5">
				<SoftwareRenderingBadge />
				<PreviewSourceToggle />
				<DrawToggle />
				<ZoomSelect />
				<Separator orientation="vertical" className="h-4" />
				{/* v0.4.0 */}
				{/* <GridPopover>
					<Button
						variant={activeGuideDefinition ? "secondary" : "text"}
						size="icon"
					>
						{activeGuideDefinition ? (
							activeGuideDefinition.renderTriggerIcon()
						) : (
							<HugeiconsIcon icon={GridTableIcon} />
						)}
					</Button>
				</GridPopover> */}
				<Button variant="text" onClick={onToggleFullscreen}>
					<HugeiconsIcon icon={FullScreenIcon} />
				</Button>
			</div>
		</div>
	);
}

function TimecodeDisplay() {
	const editor = useEditor();
	const totalDuration = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	const [currentTime, setCurrentTime] = useState<MediaTime>(() =>
		editor.playback.getCurrentTime(),
	);

	useEffect(() => {
		const unsubscribeUpdate = editor.playback.onUpdate(setCurrentTime);
		const unsubscribeSeek = editor.playback.onSeek(setCurrentTime);
		return () => {
			unsubscribeUpdate();
			unsubscribeSeek();
		};
	}, [editor.playback]);

	return (
		<div className="flex items-center">
			<EditableTimecode
				time={currentTime}
				duration={totalDuration}
				format="HH:MM:SS:FF"
				fps={fps}
				onTimeChange={({ time }) => editor.playback.seek({ time })}
				className="text-center"
			/>
			<span className="text-muted-foreground px-2 font-mono text-xs">/</span>
			<span className="text-muted-foreground font-mono text-xs">
				{formatTimecode({
					time: totalDuration,
					format: "HH:MM:SS:FF",
					rate: fps,
				})}
			</span>
		</div>
	);
}

function ZoomSelect() {
	const { isAtFit, zoomPercent, fitToScreen, setViewportPercent } =
		usePreviewViewport();

	const displayLabel = isAtFit ? "Fit" : `${zoomPercent}%`;

	const onValueChange = (value: string) => {
		if (value === "fit") {
			fitToScreen();
		} else {
			setViewportPercent({ percent: Number(value) });
		}
	};

	return (
		<Select
			value={isAtFit ? "fit" : String(zoomPercent)}
			onValueChange={onValueChange}
		>
			<SelectTrigger className="tabular-nums">{displayLabel}</SelectTrigger>
			<SelectContent>
				<SelectItem value="fit">Fit</SelectItem>
				<SelectSeparator />
				{PREVIEW_ZOOM_PRESETS.map((preset) => (
					<SelectItem key={preset} value={String(preset)}>
						{preset}%
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function PlayPauseButton() {
	const { t } = useI18n();
	const isPlaying = useEditor((e) => e.playback.getIsPlaying());

	return (
		<Button
			variant="text"
			size="icon"
			aria-label={isPlaying ? t("pause") : t("play")}
			onClick={() => invokeAction("toggle-play")}
		>
			<HugeiconsIcon icon={isPlaying ? PauseIcon : PlayIcon} />
		</Button>
	);
}
