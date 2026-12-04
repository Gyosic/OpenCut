"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEditor } from "@/editor/use-editor";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/i18n/provider";
import { ProjectArchiveError } from "@/project/archive/archive";
import { downloadBlob } from "@/utils/browser";

const ERROR_MESSAGES: Record<ProjectArchiveError["code"], MessageKey> = {
	INVALID_ARCHIVE: "backupInvalid",
	UNSUPPORTED_VERSION: "backupVersion",
	MISSING_MEDIA: "backupMissing",
	EXTERNAL_ASSET: "backupExternal",
	STORAGE_FULL: "backupStorage",
	RESTORE_FAILED: "backupRestoreFailed",
};

export function ProjectArchiveControls({
	canExport = false,
}: {
	canExport?: boolean;
}) {
	const editor = useEditor();
	const router = useRouter();
	const input = useRef<HTMLInputElement>(null);
	const running = useRef(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const { t } = useI18n();
	const run = async (action: () => Promise<void>) => {
		if (running.current) return;
		running.current = true;
		setBusy(true);
		setError(null);
		try {
			await action();
		} catch (failure) {
			setError(
				t(
					failure instanceof ProjectArchiveError
						? ERROR_MESSAGES[failure.code]
						: "backupFailed",
				),
			);
		} finally {
			running.current = false;
			setBusy(false);
		}
	};
	const save = () =>
		run(async () => {
			const name =
				editor.project
					.getActive()
					.metadata.name.replace(/[\\/:*?"<>|]/g, "_") || "project";
			const blob = await editor.project.exportBackup();
			downloadBlob({ blob, filename: `${name}.opencut` });
		});
	return (
		<div className="relative flex items-center gap-2" aria-busy={busy}>
			{canExport ? (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button variant="outline" size="sm" disabled={busy}>
							{busy ? t("backupBusy") : t("projectFile")}
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						<DropdownMenuItem
							onSelect={() => {
								void save();
							}}
						>
							{t("backupProject")}
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={() => input.current?.click()}>
							{t("restoreProject")}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			) : (
				<Button
					variant="outline"
					disabled={busy}
					onClick={() => input.current?.click()}
				>
					{busy ? t("backupBusy") : t("restoreProject")}
				</Button>
			)}
			<input
				ref={input}
				type="file"
				accept=".opencut"
				className="sr-only"
				tabIndex={-1}
				aria-label={t("restoreProject")}
				disabled={busy}
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file)
						void run(async () => {
							const id = await editor.project.importBackup({ file });
							router.push(`/editor/${id}`);
						});
				}}
			/>
			{error && (
				<p
					role="alert"
					className="absolute right-0 top-full z-50 mt-2 w-80 rounded border bg-background p-3 text-sm text-destructive"
				>
					{error}
				</p>
			)}
		</div>
	);
}
