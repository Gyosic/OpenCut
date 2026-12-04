"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useOverlayOpenChange } from "@/components/ui/use-overlay-open-change";
import { useI18n } from "@/i18n/provider";
import { CliAccounts } from "./cli-accounts";
import { useAgentConnectionStore } from "./connection-store";
import { useAgentChatStore } from "./chat-store";

/** Always mounted in the header: changing asset tabs cannot cancel login. */
export function AgentAccountsButton() {
	const { t } = useI18n();
	const { config, configError, authBusy, setAuthBusy, refresh } = useAgentConnectionStore();
	const running = useAgentChatStore((state) => state.running);
	const [open, setOpen] = useState(false);
	const dialog = useRef<HTMLDialogElement>(null);
	const titleId = useId();
	useOverlayOpenChange({ open });
	useEffect(() => {
		void refresh();
		const onFocus = () => {
			void refresh();
		};
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [refresh]);
	return (
		<>
			<Button
				variant="ghost"
				size="sm"
				aria-label={t("aiAccounts")}
				onClick={() => {
					setOpen(true);
					dialog.current?.showModal();
					void refresh();
				}}
			>
				{t("aiAccounts")}
				{authBusy ? "…" : ""}
			</Button>
			<dialog
				ref={dialog}
				aria-labelledby={titleId}
				className="bg-background text-foreground m-auto max-h-[85vh] w-[min(32rem,calc(100vw-2rem))] overflow-auto overscroll-contain rounded-lg border p-5 backdrop:bg-black/60 backdrop:overflow-hidden backdrop:overscroll-contain"
				onClose={() => setOpen(false)}
			>
				<div className="mb-4 flex items-center justify-between gap-3">
					<h1 id={titleId} className="font-medium">
						{t("aiAccounts")}
					</h1>
					<Button
						variant="ghost"
						size="sm"
						onClick={() => dialog.current?.close()}
					>
						{t("chatCloseAccounts")}
					</Button>
				</div>
				{config && config !== "error" ? (
					<CliAccounts
						config={config}
						disabled={running}
						onBusy={setAuthBusy}
						onChanged={async (provider, changed, action) => {
							await refresh({ force: true });
							if (!changed) return true;
							const updated = useAgentConnectionStore.getState().config;
							const status =
								updated && updated !== "error"
									? provider === "claude"
										? updated.cli
										: updated.codex
									: null;
							if (
								status?.auth !==
								(action === "login" ? "authenticated" : "signed_out")
							)
								return false;
							const chat = useAgentChatStore.getState();
							if (action === "login")
								chat.setSelection({
									mode: provider === "claude" ? "cli" : "codex",
									model: "",
								});
							chat.reset();
							return true;
						}}
					/>
				) : (
					<p role="status">
						{t(
							config === "error" ? "chatConfigFailed" : "chatCheckingAccounts",
						)}
					</p>
				)}
				{configError && <p role="status" className="mt-2 text-sm text-destructive">{t("chatConfigFailed")}</p>}
				<Button
					className="mt-3"
					size="sm"
					variant="secondary"
					disabled={authBusy}
					onClick={() => void refresh()}
				>
					{t("chatRefreshConnection")}
				</Button>
			</dialog>
		</>
	);
}
