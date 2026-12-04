import { Button } from "@/components/ui/button";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useEffect, useReducer, useRef, useState } from "react";
import {
	generateTimelineCaptions,
	TranscriptionJobError,
} from "@/transcription/generate";
import {
	DEFAULT_TRANSCRIPTION_MODEL,
	TRANSCRIPTION_MODELS,
} from "@/transcription/models";
import { useEditor } from "@/editor/use-editor";
import { TRANSCRIPTION_DIAGNOSTICS_SCOPE } from "@/transcription/diagnostics";

import { TRANSCRIPTION_LANGUAGES } from "@/transcription/supported-languages";
import type {
	CaptionChunk,
	TranscriptionLanguage,
	TranscriptionProgress,
	TranscriptionModelId,
} from "@/transcription/types";

import { insertCaptionChunksAsTextTrack } from "@/subtitles/insert";
import { parseSubtitleFile } from "@/subtitles/parse";
import { Spinner } from "@/components/ui/spinner";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
} from "@/components/section";
import { AlertCircleIcon, CloudUploadIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { DiagnosticSeverity } from "@/diagnostics/types";
import { useI18n } from "@/i18n/provider";
import { SubtitleTrackEditor } from "./track-editor";
import { SourceTranscriptPanel } from "./source-transcript";
import { TranscriptionJobsStatus } from "./transcription-jobs";
import { SilenceEditing } from "./silence-editing";
import { EditSuggestions } from "@/editing/components/edit-suggestions";
import { ShortsSection } from "@/shorts/components/shorts-section";

const DIAGNOSTIC_BUTTON_VARIANT: Record<
	DiagnosticSeverity,
	"caution" | "destructive-foreground"
> = {
	caution: "caution",
	error: "destructive-foreground",
};

type ProcessingState =
	| { status: "idle"; error: string | null; warnings: string[] }
	| { status: "processing"; step: string };

type ProcessingAction =
	| { type: "start"; step: string }
	| { type: "update_step"; step: string }
	| { type: "succeed"; warnings: string[] }
	| { type: "fail"; error: string };

const IDLE_STATE: ProcessingState = {
	status: "idle",
	error: null,
	warnings: [],
};

function processingReducer(
	state: ProcessingState,
	action: ProcessingAction,
): ProcessingState {
	switch (action.type) {
		case "start":
			return { status: "processing", step: action.step };
		case "update_step":
			if (state.status !== "processing") return state;
			return { status: "processing", step: action.step };
		case "succeed":
			return { status: "idle", error: null, warnings: action.warnings };
		case "fail":
			return { status: "idle", error: action.error, warnings: [] };
	}
}

/** Korean measurements per model (T6.9, docs/PERFORMANCE.md). */
const STT_MODEL_HINTS = {
	"whisper-tiny": "sttModelHintTiny",
	"whisper-small": "sttModelHintSmall",
	"whisper-medium": "sttModelHintMedium",
	"whisper-large-v3-turbo": "sttModelHintLarge",
} as const satisfies Record<TranscriptionModelId, string>;

export function Captions() {
	const { t } = useI18n();
	const [selectedLanguage, setSelectedLanguage] =
		useState<TranscriptionLanguage>("auto");
	const [modelId, setModelId] = useState<TranscriptionModelId>(
		DEFAULT_TRANSCRIPTION_MODEL,
	);
	const controller = useRef<AbortController | null>(null);
	useEffect(() => () => controller.current?.abort(), []);
	const [processing, dispatch] = useReducer(processingReducer, IDLE_STATE);
	const containerRef = useRef<HTMLDivElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const editor = useEditor();
	const scope = useEditor(
		(e) =>
			`${e.project.getActive().metadata.id}:${e.scenes.getActiveScene().id}`,
	);
	const [preferredTrackId, setPreferredTrackId] = useState<string | null>(null);
	const [sourceBusy, setSourceBusy] = useState(false);
	const [jobsBusy, setJobsBusy] = useState(false);

	const isProcessing = processing.status === "processing";

	const activeDiagnostics = useEditor((e) =>
		e.diagnostics.getActive({ scope: TRANSCRIPTION_DIAGNOSTICS_SCOPE }),
	);

	const handleProgress = (progress: TranscriptionProgress) => {
		if (progress.status === "loading-model") {
			dispatch({
				type: "update_step",
				step: t("sttLoading", { progress: Math.round(progress.progress) }),
			});
		} else if (progress.status === "transcribing") {
			dispatch({ type: "update_step", step: t("sttTranscribing") });
		} else if (
			progress.status === "extracting-audio" ||
			progress.status === "preparing-audio" ||
			progress.status === "generating-captions"
		) {
			dispatch({
				type: "update_step",
				step: t(
					progress.status === "extracting-audio"
						? "sttExtracting"
						: progress.status === "preparing-audio"
							? "sttPreparing"
							: "sttGenerating",
				),
			});
		}
	};

	const insertCaptions = ({
		captions,
	}: {
		captions: CaptionChunk[];
	}): boolean => {
		const trackId = insertCaptionChunksAsTextTrack({ editor, captions });
		if (trackId) setPreferredTrackId(trackId);
		return trackId !== null;
	};

	const handleGenerateTranscript = async () => {
		if (controller.current) return;
		const abort = new AbortController();
		controller.current = abort;
		dispatch({ type: "start", step: t("sttExtracting") });
		try {
			const { trackId } = await generateTimelineCaptions({
				editor,
				modelId,
				language: selectedLanguage,
				signal: abort.signal,
				onProgress: handleProgress,
			});
			setPreferredTrackId(trackId);
			dispatch({ type: "succeed", warnings: [] });
		} catch (error) {
			if (abort.signal.aborted) dispatch({ type: "succeed", warnings: [] });
			else
				dispatch({
					type: "fail",
					error:
						error instanceof TranscriptionJobError
							? t(
									error.code === "STALE_TRANSCRIPTION"
										? "sttStale"
										: "sttEmpty",
								)
							: error instanceof Error
								? error.message
								: t("sttFailed"),
				});
		} finally {
			if (controller.current === abort) controller.current = null;
		}
	};

	const handleImportClick = () => {
		fileInputRef.current?.click();
	};

	const handleImportFile = async ({ file }: { file: File }) => {
		const revision = editor.command.getRevision();
		const projectId = editor.project.getActive().metadata.id;
		const sceneId = editor.scenes.getActiveScene().id;
		dispatch({ type: "start", step: t("subtitleReading") });
		try {
			const input = await file.text();
			if (
				editor.command.getRevision() !== revision ||
				editor.project.getActiveOrNull()?.metadata.id !== projectId ||
				editor.scenes.getActiveSceneOrNull()?.id !== sceneId
			)
				throw new Error(t("sttStale"));
			const result = parseSubtitleFile({
				fileName: file.name,
				input,
			});

			if (result.captions.length === 0) {
				dispatch({
					type: "fail",
					error: t("subtitleNoCues"),
				});
				return;
			}

			dispatch({ type: "update_step", step: t("subtitleImporting") });

			if (!insertCaptions({ captions: result.captions })) {
				dispatch({ type: "fail", error: "No captions were generated" });
				return;
			}

			const nextWarnings = [...result.warnings];
			if (result.skippedCueCount > 0) {
				nextWarnings.unshift(
					t("subtitleSkipped", { count: result.skippedCueCount }),
				);
			}

			dispatch({ type: "succeed", warnings: nextWarnings });
		} catch (error) {
			console.error("Subtitle import failed:", error);
			dispatch({
				type: "fail",
				error:
					error instanceof Error
						? error.message
						: "An unexpected error occurred",
			});
		}
	};

	const handleFileChange = async ({
		event,
	}: {
		event: React.ChangeEvent<HTMLInputElement>;
	}) => {
		const file = event.target.files?.[0];
		if (event.target) {
			event.target.value = "";
		}
		if (!file) return;

		await handleImportFile({ file });
	};

	const handleLanguageChange = ({ value }: { value: string }) => {
		if (value === "auto") {
			setSelectedLanguage("auto");
			return;
		}

		const matchedLanguage = TRANSCRIPTION_LANGUAGES.find(
			(language) => language.code === value,
		);
		if (!matchedLanguage) return;
		setSelectedLanguage(matchedLanguage.code);
	};

	const error = processing.status === "idle" ? processing.error : null;
	const warnings = processing.status === "idle" ? processing.warnings : [];

	return (
		<PanelView
			title={t("captions")}
			contentClassName="px-0 flex flex-col h-full"
			actions={
				<TooltipProvider>
					<div className="flex items-center gap-1.5">
						{!isProcessing &&
							activeDiagnostics.map((diagnostic) => (
								<Tooltip key={diagnostic.id}>
									<TooltipTrigger asChild>
										<Button
											variant={DIAGNOSTIC_BUTTON_VARIANT[diagnostic.severity]}
											size="icon"
											aria-label={diagnostic.message}
										>
											<HugeiconsIcon icon={AlertCircleIcon} size={16} />
										</Button>
									</TooltipTrigger>
									<TooltipContent>{diagnostic.message}</TooltipContent>
								</Tooltip>
							))}
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={handleImportClick}
							disabled={isProcessing || sourceBusy || jobsBusy}
							className="items-center justify-center gap-1.5"
						>
							<HugeiconsIcon icon={CloudUploadIcon} />
							{t("import")}
						</Button>
					</div>
				</TooltipProvider>
			}
			ref={containerRef}
		>
			<input
				ref={fileInputRef}
				type="file"
				accept=".srt,.ass,.vtt"
				className="hidden"
				onChange={(event) => void handleFileChange({ event })}
			/>
			<Section
				showTopBorder={false}
				showBottomBorder={false}
				className="shrink-0"
			>
				<SectionContent className="flex flex-col gap-4 pt-1">
					<SectionFields>
						<SectionField label={t("language")}>
							<Select
								disabled={isProcessing || sourceBusy || jobsBusy}
								value={selectedLanguage}
								onValueChange={(value) => handleLanguageChange({ value })}
							>
								<SelectTrigger>
									<SelectValue placeholder={t("selectLanguage")} />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="auto">{t("autoDetect")}</SelectItem>
									{TRANSCRIPTION_LANGUAGES.map((language) => (
										<SelectItem key={language.code} value={language.code}>
											{language.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</SectionField>
						<SectionField label={t("sttModel")}>
							<select
								aria-label={t("sttModel")}
								className="bg-background h-9 w-full rounded-md border px-2 text-sm"
								value={modelId}
								disabled={isProcessing || sourceBusy || jobsBusy}
								onChange={(event) =>
									setModelId(event.target.value as TranscriptionModelId)
								}
							>
								{TRANSCRIPTION_MODELS.map((model) => (
									<option key={model.id} value={model.id}>
										{model.name}
									</option>
								))}
							</select>
							<p
								className="text-muted-foreground mt-1 text-xs"
								data-testid="stt-model-hint"
							>
								{t(STT_MODEL_HINTS[modelId])}
							</p>
						</SectionField>
					</SectionFields>
					<p className="text-muted-foreground text-xs">{t("sttLocalHint")}</p>

					<Button
						type="button"
						className="mt-auto w-full"
						onClick={handleGenerateTranscript}
						disabled={
							isProcessing ||
							sourceBusy ||
							jobsBusy ||
							activeDiagnostics.length > 0
						}
					>
						{isProcessing && <Spinner className="mr-1" aria-hidden="true" />}
						{isProcessing ? processing.step : t("sttGenerate")}
					</Button>
					{isProcessing && (
						<Button
							variant="secondary"
							onClick={() => controller.current?.abort()}
						>
							{t("sttCancel")}
						</Button>
					)}
					{error && (
						<div className="bg-destructive/10 border-destructive/20 rounded-md border p-3">
							<p className="text-destructive text-sm">{error}</p>
						</div>
					)}
					{warnings.length > 0 && (
						<div className="rounded-md border border-amber-500/20 bg-amber-500/10 p-3">
							<ul className="space-y-1 text-sm text-amber-700">
								{warnings.map((warning) => (
									<li key={warning}>{warning}</li>
								))}
							</ul>
						</div>
					)}
				</SectionContent>
			</Section>
			<TranscriptionJobsStatus key={`jobs:${scope}`} onBusy={setJobsBusy} />
			<SilenceEditing key={`silence:${scope}`} />
			<EditSuggestions />
			<ShortsSection />
			<SourceTranscriptPanel
				key={scope}
				language={selectedLanguage}
				modelId={modelId}
				disabled={isProcessing || jobsBusy}
				onBusy={setSourceBusy}
				onCaptions={setPreferredTrackId}
			/>
			<SubtitleTrackEditor
				key={`${scope}:${preferredTrackId}`}
				preferredTrackId={preferredTrackId}
			/>
		</PanelView>
	);
}
