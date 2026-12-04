"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { UnsavedMarker } from "@/core/managers/save-manager";
import { projectPresence } from "@/project/project-presence";

const clock = (ms: number) =>
	new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Autosave state in the header, with a retry button after a failure (T6.4). */
export function SaveStatusIndicator() {
	const { t } = useI18n();
	const editor = useEditor();
	const status = useSyncExternalStore(
		editor.save.subscribe,
		editor.save.getStatus,
		editor.save.getStatus,
	);
	if (status.state === "error")
		return (
			<span
				className="text-destructive flex items-center gap-1 text-xs"
				data-testid="save-status"
				data-state="error"
				role="alert"
				title={status.message}
			>
				{t("saveFailed")}
				<Button
					size="sm"
					variant="outline"
					className="h-6 px-2 text-xs"
					onClick={() => void editor.save.retryNow()}
				>
					{t("saveRetry")}
				</Button>
			</span>
		);
	const label =
		status.state === "saving"
			? t("saveSaving")
			: status.state === "pending"
				? t("savePending")
				: status.savedAt
					? t("saveSavedAt", { time: clock(status.savedAt) })
					: t("saveSaved");
	return (
		<span
			className="text-muted-foreground text-xs tabular-nums"
			data-testid="save-status"
			data-state={status.state}
		>
			{label}
		</span>
	);
}

/**
 * Notices when a project opens: the previous session ended with unsaved
 * changes, or the project is also open in another tab (T6.4, D-045).
 */
export function SessionNotices() {
	const { t } = useI18n();
	const editor = useEditor();
	const projectId = useEditor(
		(current) => current.project.getActiveOrNull()?.metadata.id ?? null,
	);
	const isLoading = useEditor((current) => current.project.getIsLoading());
	const presence = projectPresence();
	const otherTabs = useSyncExternalStore(
		presence.subscribe,
		presence.getOtherTabs,
		() => 0,
	);
	const [unsaved, setUnsaved] = useState<UnsavedMarker | null>(null);

	useEffect(() => {
		if (!projectId || isLoading) return;
		presence.open({ projectId });
		setUnsaved(editor.save.takeUnsavedMarker({ projectId }));
	}, [editor, presence, projectId, isLoading]);

	useEffect(() => () => presence.close(), [presence]);

	// With another tab open, its marker is live, not a sign of a crash.
	const showUnsaved =
		unsaved && unsaved.projectId === projectId && otherTabs === 0;
	if (!showUnsaved && otherTabs === 0) return null;
	return (
		<div className="flex flex-col gap-1 px-3 pb-1">
			{otherTabs > 0 && (
				<p
					className="rounded-md bg-amber-500/15 px-3 py-1.5 text-xs"
					data-testid="multi-tab-warning"
					role="alert"
				>
					{t("multiTabWarning")}
				</p>
			)}
			{showUnsaved && (
				<p
					className="flex items-center justify-between gap-2 rounded-md bg-amber-500/15 px-3 py-1.5 text-xs"
					data-testid="unsaved-notice"
					role="status"
				>
					<span>{t("unsavedNotice", { time: clock(unsaved.since) })}</span>
					<Button
						size="sm"
						variant="text"
						className="h-6 px-2 text-xs"
						onClick={() => setUnsaved(null)}
					>
						{t("dismiss")}
					</Button>
				</p>
			)}
		</div>
	);
}
