import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { TextElement } from "@/timeline";
import { mediaTimeToSeconds } from "@/wasm";
import { downloadBlob } from "@/utils/browser";
import { updateSubtitle } from "../edit";
import { serializeSubtitles, textTrackCaptions } from "../serialize";

const inputClass =
	"bg-background w-full rounded border px-2 py-1 text-sm focus-visible:outline-2 user-invalid:border-destructive";

export function SubtitleTrackEditor({
	preferredTrackId,
}: {
	preferredTrackId: string | null;
}) {
	const { t } = useI18n();
	const tracks = useEditor((e) => e.scenes.getActiveScene().tracks.overlay);
	const [chosenId, setChosenId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const id = useId();
	const trackId = chosenId ?? preferredTrackId ?? "";
	const track = tracks.find(
		(item) => item.type === "text" && item.id === trackId,
	);
	const exportFile = (format: "srt" | "vtt") => {
		if (track?.type !== "text") return;
		try {
			const content = serializeSubtitles({
				captions: textTrackCaptions({ track }),
				format,
			});
			const name =
				track.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").slice(0, 100) ||
				"captions";
			downloadBlob({
				blob: new Blob([content], {
					type:
						format === "vtt"
							? "text/vtt;charset=utf-8"
							: "application/x-subrip;charset=utf-8",
				}),
				filename: `${name}.${format}`,
			});
			setError(null);
		} catch {
			setError(t("subtitleExportFailed"));
		}
	};
	return (
		<section
			className="space-y-3 border-t p-3"
			aria-labelledby={`${id}-heading`}
		>
			<h3 id={`${id}-heading`} className="text-sm font-medium">
				{t("subtitleEditor")}
			</h3>
			<label htmlFor={`${id}-track`} className="block text-sm">
				{t("subtitleTrack")}
			</label>
			<select
				id={`${id}-track`}
				className={inputClass}
				value={track?.id ?? ""}
				onChange={(event) => {
					setChosenId(event.target.value);
					setError(null);
				}}
			>
				<option value="">{t("subtitleSelectTrack")}</option>
				{tracks
					.filter((item) => item.type === "text")
					.map((item) => (
						<option key={item.id} value={item.id}>
							{item.name}
						</option>
					))}
			</select>
			<p className="text-muted-foreground text-xs">{t("subtitleExportHint")}</p>
			{track?.type === "text" && (
				<>
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={!textTrackCaptions({ track }).length}
							onClick={() => exportFile("srt")}
						>
							{t("subtitleExportSrt")}
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={!textTrackCaptions({ track }).length}
							onClick={() => exportFile("vtt")}
						>
							{t("subtitleExportVtt")}
						</Button>
					</div>
					{[...track.elements]
						.sort((a, b) => a.startTime - b.startTime)
						.map((element, index) => (
							<SubtitleRow
								key={element.id}
								trackId={track.id}
								element={element}
								index={index}
							/>
						))}
				</>
			)}
			<p role="status" className="text-destructive text-sm">
				{error}
			</p>
		</section>
	);
}

function SubtitleRow({
	trackId,
	element,
	index,
}: {
	trackId: string;
	element: TextElement;
	index: number;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const id = useId();
	const [text, setText] = useState(element.content);
	const [start, setStart] = useState(
		String(mediaTimeToSeconds({ time: element.startTime })),
	);
	const [end, setEnd] = useState(
		String(
			mediaTimeToSeconds({ time: element.startTime }) +
				mediaTimeToSeconds({ time: element.duration }),
		),
	);
	const [invalid, setInvalid] = useState(false);
	const [saved, setSaved] = useState(false);
	useEffect(() => {
		setText(element.content);
		setStart(String(mediaTimeToSeconds({ time: element.startTime })));
		setEnd(
			String(
				mediaTimeToSeconds({ time: element.startTime }) +
					mediaTimeToSeconds({ time: element.duration }),
			),
		);
		setInvalid(false);
	}, [element.content, element.startTime, element.duration]);
	return (
		<form
			aria-label={t("subtitleCue", { number: index + 1 })}
			className="space-y-2 rounded border p-2"
			onSubmit={(event) => {
				event.preventDefault();
				const valid =
					!!text.trim() &&
					start.trim() !== "" &&
					end.trim() !== "" &&
					Number.isFinite(Number(start)) &&
					Number.isFinite(Number(end)) &&
					Number(start) >= 0 &&
					Number(end) > Number(start);
				if (!valid) {
					setInvalid(true);
					const field = event.currentTarget.elements.namedItem(
						Number(end) <= Number(start) ? "end" : "text",
					);
					if (field instanceof HTMLElement)
						requestAnimationFrame(() => field.focus());
					return;
				}
				try {
					updateSubtitle({
						editor,
						trackId,
						elementId: element.id,
						text,
						start: Number(start),
						end: Number(end),
					});
					setSaved(true);
				} catch {
					setInvalid(true);
				}
			}}
			onInvalid={() => setInvalid(true)}
			onInput={() => {
				setInvalid(false);
				setSaved(false);
			}}
		>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs">
					{t("subtitleCue", { number: index + 1 })}
				</span>
				<Button
					type="button"
					variant="text"
					size="sm"
					onClick={() => editor.playback.seek({ time: element.startTime })}
				>
					{t("subtitleSeek")}
				</Button>
			</div>
			<label htmlFor={`${id}-text`} className="block text-xs">
				{t("content")}
			</label>
			<textarea
				id={`${id}-text`}
				name="text"
				required
				rows={2}
				className={inputClass}
				value={text}
				onChange={(event) => setText(event.target.value)}
				aria-invalid={invalid}
				aria-describedby={invalid ? `${id}-error` : undefined}
			/>
			<div className="grid grid-cols-2 gap-2">
				<label className="text-xs" htmlFor={`${id}-start`}>
					{t("subtitleStart")}
					<input
						id={`${id}-start`}
						name="start"
						required
						type="number"
						min="0"
						step="any"
						className={inputClass}
						value={start}
						onChange={(event) => setStart(event.target.value)}
						aria-invalid={invalid}
						aria-describedby={invalid ? `${id}-error` : undefined}
					/>
				</label>
				<label className="text-xs" htmlFor={`${id}-end`}>
					{t("subtitleEnd")}
					<input
						id={`${id}-end`}
						name="end"
						required
						type="number"
						min="0"
						step="any"
						className={inputClass}
						value={end}
						onChange={(event) => setEnd(event.target.value)}
						aria-invalid={invalid}
						aria-describedby={invalid ? `${id}-error` : undefined}
					/>
				</label>
			</div>
			<p id={`${id}-error`} role="status" className="text-destructive text-xs">
				{invalid ? t("subtitleInvalid") : saved ? t("subtitleSaved") : ""}
			</p>
			<div className="flex gap-2">
				<Button type="submit" size="sm">
					{t("subtitleSave")}
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() =>
						editor.timeline.deleteElements({
							elements: [{ trackId, elementId: element.id }],
						})
					}
				>
					{t("delete")}
				</Button>
			</div>
		</form>
	);
}
