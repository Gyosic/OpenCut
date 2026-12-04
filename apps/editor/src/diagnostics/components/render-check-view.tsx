"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	type CheckStatus,
	formatRenderCheck,
	type RenderCheckResult,
	runRenderCheck,
} from "@/diagnostics/render-check";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/utils/ui";

const STATUS_CLASS: Record<CheckStatus, string> = {
	ok: "text-green-600 dark:text-green-400",
	warn: "text-amber-600 dark:text-amber-400",
	fail: "text-destructive",
	skipped: "text-muted-foreground",
};

/** Settings → Rendering check (T6.8, D-048). */
export function RenderCheckView() {
	const { t } = useI18n();
	const [running, setRunning] = useState(false);
	const [result, setResult] = useState<RenderCheckResult | null>(null);
	const [copied, setCopied] = useState(false);

	const label = (status: CheckStatus) =>
		t(
			status === "ok"
				? "renderCheckOk"
				: status === "warn"
					? "renderCheckWarn"
					: status === "fail"
						? "renderCheckFail"
						: "renderCheckSkipped",
		);

	const run = async () => {
		setRunning(true);
		setCopied(false);
		try {
			setResult(await runRenderCheck());
		} finally {
			setRunning(false);
		}
	};

	const line = result ? formatRenderCheck(result) : "";
	const rows: Array<{
		key: string;
		name: string;
		status: CheckStatus;
		detail: string;
	}> = result
		? [
				{
					key: "renderer",
					name: t("renderCheckRenderer"),
					status: result.checks.renderer,
					detail: `${result.renderer.backend}${result.renderer.description ? ` · ${result.renderer.description}` : ""}`,
				},
				{
					key: "colors",
					name: t("renderCheckColors"),
					status: result.checks.colors,
					detail: "",
				},
				{
					key: "blur",
					name: t("renderCheckBlur"),
					status: result.checks.blur,
					detail: result.blurDelta === null ? "" : `Δ${result.blurDelta}`,
				},
				{
					key: "export",
					name: t("renderCheckExport"),
					status: result.checks.export,
					detail: result.export ? `${result.export.seconds.toFixed(2)}s` : "",
				},
			]
		: [];

	return (
		<div className="flex flex-col gap-3 px-4 py-3" data-testid="render-check">
			<p className="text-muted-foreground text-xs leading-relaxed">
				{t("renderCheckHint")}
			</p>
			<Button
				variant="secondary"
				disabled={running}
				onClick={() => void run()}
				data-testid="render-check-run"
			>
				{running ? t("renderCheckRunning") : t("renderCheckRun")}
			</Button>
			{result && (
				<div
					className="flex flex-col gap-2 text-sm"
					data-testid="render-check-result"
					data-verdict={result.verdict}
				>
					<div className="flex items-center justify-between font-medium">
						<span>{t("renderCheckVerdict")}</span>
						<span className={STATUS_CLASS[result.verdict]}>
							{label(result.verdict)}
						</span>
					</div>
					{rows.map((row) => (
						<div
							key={row.key}
							className="flex items-center justify-between gap-2"
							data-testid={`render-check-${row.key}`}
							data-status={row.status}
						>
							<span className="text-muted-foreground">{row.name}</span>
							<span className="flex min-w-0 items-center gap-2">
								{row.detail && (
									<span className="text-muted-foreground truncate text-xs">
										{row.detail}
									</span>
								)}
								<span className={cn("shrink-0", STATUS_CLASS[row.status])}>
									{label(row.status)}
								</span>
							</span>
						</div>
					))}
					{result.renderer.software && (
						<p className="text-xs text-amber-600 dark:text-amber-400">
							{t("renderCheckSoftwareHint")}
						</p>
					)}
					{result.error && (
						<p className="text-destructive break-all text-xs">{result.error}</p>
					)}
					<code
						className="bg-muted break-all rounded p-2 text-xs"
						data-testid="render-check-line"
					>
						{line}
					</code>
					<Button
						variant="outline"
						size="sm"
						onClick={() => {
							void navigator.clipboard
								?.writeText(line)
								.then(() => setCopied(true))
								.catch(() => setCopied(false));
						}}
					>
						{copied ? t("renderCheckCopied") : t("renderCheckCopy")}
					</Button>
					<p className="text-muted-foreground text-xs">
						{t("renderCheckReportHint")}
					</p>
				</div>
			)}
		</div>
	);
}
