"use client";

import { useI18n } from "@/i18n/provider";
import { useId, useState } from "react";
import { TransitionTopIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/utils/ui";
import {
	getExportMimeType,
	getExportFileExtension,
	downloadBuffer,
} from "@/export";
import { Check, Copy, Download, RotateCcw, X } from "lucide-react";
import {
	EXPORT_FORMAT_VALUES,
	EXPORT_QUALITY_VALUES,
	type ExportFormat,
	type ExportQuality,
} from "@/export";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { DEFAULT_EXPORT_OPTIONS } from "@/export/defaults";

function isExportFormat(value: string): value is ExportFormat {
	return EXPORT_FORMAT_VALUES.some((formatValue) => formatValue === value);
}

function isExportQuality(value: string): value is ExportQuality {
	return EXPORT_QUALITY_VALUES.some((qualityValue) => qualityValue === value);
}

export function ExportButton() {
	const { t } = useI18n();
	const [isExportPopoverOpen, setIsExportPopoverOpen] = useState(false);
	const statusId = useId();
	const activeProject = useEditor((e) => e.project.getActiveOrNull());
	const hasProject = !!activeProject;
	const { isExporting, progress, result } = useEditor((e) =>
		e.project.getExportState(),
	);

	return (
		<Popover open={isExportPopoverOpen} onOpenChange={setIsExportPopoverOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={cn(
						"flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-[0.12rem] py-[0.12rem] text-white",
						hasProject ? "cursor-pointer" : "cursor-not-allowed opacity-50",
					)}
					disabled={!hasProject}
					aria-label={t("export")}
					aria-describedby={statusId}
					data-exporting={isExporting}
				>
					<div className="relative flex items-center gap-1.5 rounded-[0.6rem] bg-linear-270 from-[#2567EC] to-[#37B6F7] px-4 py-1 shadow-[0_1px_3px_0px_rgba(0,0,0,0.65)]">
						<HugeiconsIcon icon={TransitionTopIcon} className="z-50 size-3.5" />
						<span className="z-50 text-[0.875rem]">
							{isExporting
								? t("exportProgress", { percent: Math.round(progress * 100) })
								: result && !result.success && !result.cancelled
									? t("exportFailed")
									: t("export")}
						</span>
						<div className="absolute top-0 left-0 z-10 flex size-full items-center justify-center rounded-[0.6rem] bg-linear-to-t from-white/0 to-white/50">
							<div className="absolute top-[0.08rem] z-50 h-[calc(100%-2px)] w-[calc(100%-2px)] rounded-[0.6rem] bg-linear-270 from-[#2567EC] to-[#37B6F7]"></div>
						</div>
					</div>
				</button>
			</PopoverTrigger>
			<span id={statusId} role="status" className="sr-only">
				{isExporting
					? t("exporting")
					: result && !result.success && !result.cancelled
						? t("exportFailed")
						: ""}
			</span>
			{hasProject && <ExportPopover onOpenChange={setIsExportPopoverOpen} />}
		</Popover>
	);
}

function ExportPopover({
	onOpenChange,
}: {
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());
	const exportState = useEditor((e) => e.project.getExportState());
	const { isExporting, progress, result: exportResult } = exportState;
	const [format, setFormat] = useState<ExportFormat>(
		DEFAULT_EXPORT_OPTIONS.format,
	);
	const [quality, setQuality] = useState<ExportQuality>(
		DEFAULT_EXPORT_OPTIONS.quality,
	);
	const [shouldIncludeAudio, setShouldIncludeAudio] = useState<boolean>(
		DEFAULT_EXPORT_OPTIONS.includeAudio ?? true,
	);

	const handleExport = async () => {
		if (!activeProject) return;

		const result = await editor.project.export({
			options: {
				format,
				quality,
				fps: activeProject.settings.fps,
				includeAudio: shouldIncludeAudio,
			},
		});

		if (result.cancelled) {
			editor.project.clearExportState();
			return;
		}

		if (result.success && result.buffer) {
			downloadBuffer({
				buffer: result.buffer,
				filename: `${activeProject.metadata.name}${getExportFileExtension({ format })}`,
				mimeType: getExportMimeType({ format }),
			});

			editor.project.clearExportState();
			onOpenChange(false);
		}
	};

	const handleCancel = () => {
		editor.project.cancelExport();
	};

	return (
		<PopoverContent className="bg-background mr-4 flex w-80 flex-col p-0">
			<div className="flex items-center justify-between p-3 border-b">
				<h3 className="font-medium text-sm">
					{isExporting ? t("exporting") : t("exportProject")}
				</h3>
				<Button
					type="button"
					variant="text"
					size="icon"
					aria-label={t("closeExportPanel")}
					onClick={() => onOpenChange(false)}
				>
					<X className="size-4" aria-hidden="true" />
				</Button>
			</div>
			{exportResult && !exportResult.success ? (
				<ExportError
					error={exportResult.error || t("unknownError")}
					onRetry={handleExport}
				/>
			) : (
				<div className="flex flex-col gap-4">
					{!isExporting && (
						<>
							<div className="flex flex-col">
								<Section collapsible defaultOpen={false} showTopBorder={false}>
									<SectionHeader>
										<SectionTitle>{t("format")}</SectionTitle>
									</SectionHeader>
									<SectionContent>
										<RadioGroup
											value={format}
											onValueChange={(value) => {
												if (isExportFormat(value)) {
													setFormat(value);
												}
											}}
										>
											<div className="flex items-center space-x-2">
												<RadioGroupItem value="mp4" id="mp4" />
												<Label htmlFor="mp4">{t("mp4")}</Label>
											</div>
											<div className="flex items-center space-x-2">
												<RadioGroupItem value="webm" id="webm" />
												<Label htmlFor="webm">{t("webm")}</Label>
											</div>
										</RadioGroup>
									</SectionContent>
								</Section>

								<Section collapsible defaultOpen={false}>
									<SectionHeader>
										<SectionTitle>{t("quality")}</SectionTitle>
									</SectionHeader>
									<SectionContent>
										<RadioGroup
											value={quality}
											onValueChange={(value) => {
												if (isExportQuality(value)) {
													setQuality(value);
												}
											}}
										>
											<div className="flex items-center space-x-2">
												<RadioGroupItem value="low" id="low" />
												<Label htmlFor="low">{t("low")}</Label>
											</div>
											<div className="flex items-center space-x-2">
												<RadioGroupItem value="medium" id="medium" />
												<Label htmlFor="medium">{t("medium")}</Label>
											</div>
											<div className="flex items-center space-x-2">
												<RadioGroupItem value="high" id="high" />
												<Label htmlFor="high">{t("high")}</Label>
											</div>
											<div className="flex items-center space-x-2">
												<RadioGroupItem value="very_high" id="very_high" />
												<Label htmlFor="very_high">{t("veryHigh")}</Label>
											</div>
										</RadioGroup>
									</SectionContent>
								</Section>

								<Section collapsible defaultOpen={false}>
									<SectionHeader>
										<SectionTitle>{t("audio")}</SectionTitle>
									</SectionHeader>
									<SectionContent>
										<div className="flex items-center space-x-2">
											<Checkbox
												id="include-audio"
												checked={shouldIncludeAudio}
												onCheckedChange={(checked) =>
													setShouldIncludeAudio(!!checked)
												}
											/>
											<Label htmlFor="include-audio">{t("includeAudio")}</Label>
										</div>
									</SectionContent>
								</Section>
							</div>

							<div className="p-3 pt-0">
								<Button onClick={handleExport} className="w-full gap-2">
									<Download className="size-4" />
									{t("export")}
								</Button>
							</div>
						</>
					)}

					{isExporting && (
						<div className="space-y-4 p-3">
							<p className="text-muted-foreground text-xs">
								{t("exportBackgroundHint")}
							</p>
							<div className="flex flex-col gap-2">
								<div className="flex items-center justify-between text-center">
									<p className="text-muted-foreground text-sm">
										{Math.round(progress * 100)}%
									</p>
									<p className="text-muted-foreground text-sm">100%</p>
								</div>
								<Progress
									value={progress * 100}
									className="w-full"
									aria-label={t("exporting")}
								/>
							</div>

							<Button
								variant="outline"
								className="w-full rounded-md"
								onClick={handleCancel}
							>
								{t("cancel")}
							</Button>
						</div>
					)}
				</div>
			)}
		</PopoverContent>
	);
}

function ExportError({
	error,
	onRetry,
}: {
	error: string;
	onRetry: () => void;
}) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);

	const handleCopy = async () => {
		await navigator.clipboard.writeText(error);
		setCopied(true);
		setTimeout(() => setCopied(false), 1000);
	};

	return (
		<div className="space-y-4 p-3">
			<div className="flex flex-col gap-1.5">
				<p className="text-destructive text-sm font-medium">
					{t("exportFailed")}
				</p>
				<p className="text-muted-foreground text-xs">{error}</p>
			</div>

			<div className="flex gap-2">
				<Button
					variant="outline"
					size="sm"
					className="h-8 flex-1 text-xs"
					onClick={handleCopy}
				>
					{copied ? <Check className="text-constructive" /> : <Copy />}
					{t("copy")}
				</Button>
				<Button
					variant="outline"
					size="sm"
					className="h-8 flex-1 text-xs"
					onClick={onRetry}
				>
					<RotateCcw />
					{t("retry")}
				</Button>
			</div>
		</div>
	);
}
