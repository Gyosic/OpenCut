"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useOverlayOpenChange } from "@/components/ui/use-overlay-open-change";
import { useAgentChatStore } from "./chat-store";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/provider";
import type { AgentConfigResponse } from "../llm/types";
import type { CliProvider } from "../cli/models";
import type { CliAuthEvent } from "../cli/auth";

/** Login runs in the official CLI; this view receives only a URL/device code. */
export function CliAccounts({
	config,
	disabled,
	onBusy,
	onChanged,
}: {
	config: AgentConfigResponse;
	disabled: boolean;
	onBusy: (busy: boolean) => void;
	onChanged: (
		provider: CliProvider,
		accountChanged: boolean,
		action: "login" | "logout",
	) => boolean | Promise<boolean>;
}) {
	const { t } = useI18n();
	const { mode, setSelection } = useAgentChatStore();
	const [pending, setPending] = useState<CliProvider | null>(null);
	const [link, setLink] = useState<string | null>(null);
	const [code, setCode] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState(false);
	const [logoutProvider, setLogoutProvider] = useState<CliProvider | null>(
		null,
	);
	const controller = useRef<AbortController | null>(null);
	const dialog = useRef<HTMLDialogElement>(null);
	useOverlayOpenChange({ open: logoutProvider !== null });
	const titleId = useId();
	const detailId = useId();
	useEffect(
		() => () => {
			controller.current?.abort();
		},
		[],
	);
	useEffect(() => {
		if (logoutProvider) dialog.current?.showModal();
	}, [logoutProvider]);

	async function run({
		provider,
		action,
	}: {
		provider: CliProvider;
		action: "login" | "logout";
	}) {
		if (controller.current || disabled) return;
		const abort = new AbortController();
		controller.current = abort;
		setPending(provider);
		setLink(null);
		setCode(null);
		setError(null);
		setDone(false);
		onBusy(true);
		let finished = false;
		try {
			const response = await fetch("/api/agent/cli/auth", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ provider, action }),
				signal: abort.signal,
			});
			if (!response.ok || !response.body)
				throw new Error(`HTTP_${response.status}`);
			const reader = response.body
				.pipeThrough(new TextDecoderStream())
				.getReader();
			let buffer = "";
			const handle = (event: CliAuthEvent) => {
				if (event.type === "link") setLink(event.url);
				if (event.type === "code") setCode(event.code);
				if (event.type === "error") throw new Error(event.code);
				if (event.type === "done") {
					finished = true;
				}
			};
			while (true) {
				const next = await reader.read();
				if (next.done) break;
				buffer += next.value;
				let newline = buffer.indexOf("\n");
				while (newline >= 0) {
					const line = buffer.slice(0, newline);
					buffer = buffer.slice(newline + 1);
					if (line.trim()) handle(JSON.parse(line));
					newline = buffer.indexOf("\n");
				}
			}
			if (buffer.trim()) handle(JSON.parse(buffer));
			if (!finished) throw new Error("Incomplete auth response");
		} catch (error) {
			if (!abort.signal.aborted)
				setError(error instanceof Error ? error.message : "AUTH_FAILED");
		} finally {
			abort.abort();
			try {
				const confirmed = await onChanged(provider, finished, action);
				if (finished) {
					setDone(confirmed);
					if (!confirmed) setError("AUTH_NOT_CONFIRMED");
				}
			} finally {
				controller.current = null;
				setPending(null);
				setLink(null);
				setCode(null);
				onBusy(false);
			}
		}
	}

	return (
		<div className="space-y-2 border-b pb-2" data-testid="cli-accounts">
			{(["claude", "codex"] as const).map((provider) => {
				const status = provider === "claude" ? config.cli : config.codex;
				const name = provider === "claude" ? "Claude" : "Codex";
				const authenticated = status?.auth === "authenticated";
				const active =
					authenticated && mode === (provider === "claude" ? "cli" : "codex");
				return (
					<div
						key={provider}
						className="space-y-1 rounded border p-2"
						data-testid={`account-${provider}`}
					>
						<p className="font-medium">{name}</p>
						<p className="break-all">
							{status?.account?.email ??
								t(
									status?.auth === "authenticated"
										? "chatAccountUnknown"
										: "chatAccountSignedOut",
								)}
							{status?.account?.plan ? ` · ${status.account.plan}` : ""}
						</p>
						{!status?.available ? (
							<p className="text-muted-foreground">
								{t("chatCliNotInstalled")}
							</p>
						) : (
							<div className="flex flex-wrap gap-1">
								<Button
									size="sm"
									variant="secondary"
									disabled={disabled || pending !== null || active}
									onClick={() => {
										if (authenticated)
											setSelection({
												mode: provider === "claude" ? "cli" : "codex",
												model: "",
											});
										else void run({ provider, action: "login" });
									}}
								>
									{t(
										active
											? "chatAccountActive"
											: authenticated
												? "chatUseAccount"
												: "chatLogin",
										{ name },
									)}
								</Button>
								<Button
									size="sm"
									variant="ghost"
									disabled={
										disabled || pending !== null || status.auth === "signed_out"
									}
									onClick={() => setLogoutProvider(provider)}
								>
									{t("chatLogout", { name })}
								</Button>
							</div>
						)}
					</div>
				);
			})}
			{pending && (
				<div className="space-y-1 rounded border p-2">
					<p>{t("chatLoginPending")}</p>
					{link && (
						<a
							className="text-primary underline"
							href={link}
							target="_blank"
							rel="noopener noreferrer"
						>
							{t("chatOpenLogin")}
						</a>
					)}
					{code && <p>{t("chatDeviceCode", { code })}</p>}
					<Button
						size="sm"
						variant="ghost"
						onClick={() => controller.current?.abort()}
					>
						{t("chatCancelLogin")}
					</Button>
				</div>
			)}
			{error && (
				<p role="alert" className="text-destructive">
					{t(
						error === "BUSY"
							? "chatLoginBusy"
							: error === "TIMEOUT"
								? "chatLoginTimeout"
								: "chatLoginFailed",
					)}
				</p>
			)}
			{done && <p role="status">{t("chatAccountUpdated")}</p>}
			<dialog
				ref={dialog}
				aria-labelledby={titleId}
				aria-describedby={detailId}
				className="bg-background text-foreground m-auto max-h-[80vh] max-w-md overflow-auto overscroll-contain space-y-4 rounded-lg border p-6 backdrop:bg-black/60 backdrop:overflow-hidden backdrop:overscroll-contain"
				onClose={() => setLogoutProvider(null)}
			>
				<h1 id={titleId} className="font-medium">
					{t("chatLogout", {
						name: logoutProvider === "claude" ? "Claude" : "Codex",
					})}
				</h1>
				<p id={detailId} className="text-sm">
					{t("chatSharedLogout")}
				</p>
				<div className="flex justify-end gap-2">
					<Button
						variant="secondary"
						autoFocus
						onClick={() => dialog.current?.close()}
					>
						{t("chatCancelLogin")}
					</Button>
					<Button
						variant="destructive"
						onClick={() => {
							dialog.current?.close();
							if (logoutProvider)
								void run({ provider: logoutProvider, action: "logout" });
						}}
					>
						{t("chatConfirmLogout")}
					</Button>
				</div>
			</dialog>
		</div>
	);
}
