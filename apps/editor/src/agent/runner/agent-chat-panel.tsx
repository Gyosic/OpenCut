"use client";

import { useEffect, useId, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	ArrowUp02Icon,
	Delete02Icon,
	StopIcon,
} from "@hugeicons/core-free-icons";
import { CliAccounts } from "./cli-accounts";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/provider";
import type { MessageKey } from "@/i18n/messages";
import { cn } from "@/utils/ui";
import type { AgentConfigResponse, LLMProviderId } from "../llm/types";
import { type ChatEntry, type ChatMode, useAgentChatStore } from "./chat-store";

const MODE_TEXT: Record<ChatMode, MessageKey> = {
	api: "chatModeApi",
	cli: "chatModeCli",
	codex: "chatModeCodex",
};

const STATUS_TEXT: Record<
	Extract<ChatEntry, { kind: "status" }>["status"],
	MessageKey
> = {
	cancelled: "chatCancelled",
	iteration_limit: "chatIterationLimit",
	max_tokens: "chatMaxTokens",
	refusal: "chatRefusal",
	error: "chatError",
};

function useAgentConfig() {
	const [refreshToken, setRefreshToken] = useState(0);
	const [config, setConfig] = useState<AgentConfigResponse | null | "error">(
		null,
	);
	useEffect(() => {
		let active = true;
		fetch("/api/agent/config", {
			cache: refreshToken > 0 ? "reload" : "no-store",
		})
			.then((response) => {
				if (!response.ok) throw new Error("Config request failed");
				return response.json() as Promise<AgentConfigResponse>;
			})
			.then((body) => active && setConfig(body))
			.catch(() => active && setConfig("error"));
		return () => {
			active = false;
		};
	}, [refreshToken]);
	return { config, refresh: () => setRefreshToken((value) => value + 1) };
}

function Entry({ entry }: { entry: ChatEntry }) {
	const { t } = useI18n();
	switch (entry.kind) {
		case "user":
			return (
				<div
					className="bg-primary text-primary-foreground ml-6 self-end whitespace-pre-wrap rounded-lg px-3 py-2 text-sm"
					data-chat-role="user"
				>
					{entry.text}
				</div>
			);
		case "assistant":
			return (
				<div
					className="bg-accent mr-6 whitespace-pre-wrap rounded-lg px-3 py-2 text-sm"
					data-chat-role="assistant"
				>
					{entry.text}
				</div>
			);
		case "tool":
			return (
				<div
					className={cn(
						"text-muted-foreground flex items-center gap-1.5 px-1 font-mono text-xs",
						!entry.ok && "text-destructive",
					)}
					data-chat-role="tool"
				>
					<span aria-hidden>
						{entry.pending ? "…" : entry.ok ? (entry.changed ? "✎" : "·") : "✕"}
					</span>
					<span>{entry.name}</span>
					{entry.errorCode && <span>{entry.errorCode}</span>}
				</div>
			);
		default:
			return (
				<div
					className={cn(
						"rounded-md border px-3 py-2 text-xs",
						entry.status === "error" && "border-destructive text-destructive",
					)}
					data-chat-role="status"
					data-chat-status={entry.status}
				>
					{t(STATUS_TEXT[entry.status], {
						code: entry.error?.code ?? "",
						message: entry.error?.message ?? "",
					})}
				</div>
			);
	}
}

/** Built-in AI chat (T2.8). Needs an API provider on the local server. */
export function AgentChatPanel() {
	const { t } = useI18n();
	const { config, refresh } = useAgentConfig();
	const {
		entries,
		running,
		send,
		stop,
		reset,
		mode,
		setMode,
		provider,
		model,
		setSelection,
		actualModel,
	} = useAgentChatStore();
	const [draft, setDraft] = useState("");
	const [authBusy, setAuthBusy] = useState(false);
	const loaded = config !== null && config !== "error";
	const modes: ChatMode[] = loaded
		? [
				...(config.available ? (["api"] as const) : []),
				...(config.cli?.available ? (["cli"] as const) : []),
				...(config.codex?.available ? (["codex"] as const) : []),
			]
		: [];
	const firstMode =
		loaded && !config.available
			? config.cli?.auth === "authenticated"
				? "cli"
				: config.codex?.auth === "authenticated"
					? "codex"
					: modes[0]
			: modes[0];
	const modeAvailable = modes.includes(mode);

	// Without an API key, chat through the subscription CLI when it is there.
	useEffect(() => {
		if (!modeAvailable && firstMode) setMode(firstMode);
	}, [modeAvailable, firstMode, setMode]);
	const scrollRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const scroller = scrollRef.current;
		if (scroller && entries.length > 0)
			scroller.scrollTop = scroller.scrollHeight;
	}, [entries.length]);

	const cliStatus = loaded
		? mode === "codex"
			? config.codex
			: config.cli
		: undefined;
	const available =
		!authBusy &&
		modeAvailable &&
		(mode === "api" || cliStatus?.auth !== "signed_out");
	const selectionId = useId();
	const modelId = useId();
	const customId = useId();
	const [customModel, setCustomModel] = useState("");
	const selectedProvider = loaded
		? config.providers.find(
				(item) => item.id === (provider ?? config.defaultProvider),
			)
		: undefined;
	const models =
		mode === "api"
			? selectedProvider
				? [selectedProvider.model]
				: []
			: (cliStatus?.models ?? []);
	const connectionValue =
		mode === "api"
			? `api:${provider ?? (loaded ? config.defaultProvider : "")}`
			: mode;
	const choose = (value: string) => {
		setCustomModel("");
		if (value.startsWith("api:"))
			setSelection({
				mode: "api",
				provider: value.slice(4) as LLMProviderId,
				model: "",
			});
		else setSelection({ mode: value as ChatMode, model: "" });
	};
	const submit = () => {
		if (!draft.trim() || running || !available) return;
		void send(draft);
		setDraft("");
	};

	return (
		<PanelView
			title={t("agent")}
			scrollRef={scrollRef}
			contentClassName="flex flex-col gap-2 pb-2"
			actions={
				<div className="flex items-center gap-1">
					{modeAvailable && (
						<span
							className="text-muted-foreground text-xs"
							data-testid="agent-chat-mode"
						>
							{t(MODE_TEXT[mode])}
						</span>
					)}
					<Button
						variant="ghost"
						size="sm"
						onClick={() => reset()}
						disabled={entries.length === 0}
					>
						<HugeiconsIcon icon={Delete02Icon} className="size-4" />
						{t("chatNew")}
					</Button>
				</div>
			}
		>
			<div className="flex min-h-full flex-col gap-2" data-testid="agent-chat">
				{modeAvailable && (
					<p
						className="text-muted-foreground break-all px-1 text-xs"
						data-testid="agent-chat-current-connection"
					>
						{mode === "api"
							? selectedProvider?.id
							: (cliStatus?.account?.email ?? t(MODE_TEXT[mode]))}{" "}
						·{" "}
						{model ||
							(mode === "api" ? selectedProvider?.model : cliStatus?.model) ||
							t("chatDefaultModel")}
					</p>
				)}
				<details className="rounded-md border p-2 text-xs">
					<summary className="cursor-pointer py-1 font-medium">
						{t("chatConnectionSettings")}
					</summary>
					{loaded && (
						<CliAccounts
							config={config}
							disabled={running}
							onBusy={setAuthBusy}
							onChanged={(accountChanged) => {
								if (accountChanged) reset();
								refresh();
							}}
						/>
					)}
					{loaded && modes.length > 0 && (
						<div
							className="space-y-2 rounded-md border p-2 text-xs"
							data-testid="agent-chat-settings"
						>
							<Button
								size="sm"
								variant="ghost"
								onClick={refresh}
								disabled={running || authBusy}
							>
								{t("chatRefreshConnection")}
							</Button>
							<label htmlFor={selectionId} className="block">
								{t("chatConnection")}
							</label>
							<select
								id={selectionId}
								className="bg-background min-h-8 w-full rounded border px-2"
								value={connectionValue}
								disabled={running || authBusy}
								onChange={(event) => choose(event.target.value)}
							>
								{config.cli?.available && (
									<option value="cli">{t("chatModeCli")}</option>
								)}
								{config.codex?.available && (
									<option value="codex">{t("chatModeCodex")}</option>
								)}
								{config.providers.map((item) => (
									<option key={item.id} value={`api:${item.id}`}>
										{item.id === "anthropic"
											? "Anthropic API"
											: "OpenAI-compatible API"}
									</option>
								))}
							</select>
							<p data-testid="agent-chat-auth">
								{mode === "api"
									? t("chatApiConfigured")
									: t(
											cliStatus?.auth === "authenticated"
												? "chatAuthenticated"
												: cliStatus?.auth === "signed_out"
													? "chatSignedOut"
													: "chatAuthUnknown",
										)}
							</p>
							<label htmlFor={modelId} className="block">
								{t("chatModel")}
							</label>
							<select
								id={modelId}
								className="bg-background min-h-8 w-full rounded border px-2"
								value={model}
								disabled={running || authBusy}
								onChange={(event) =>
									setSelection({ mode, provider, model: event.target.value })
								}
							>
								<option value="">
									{t("chatDefaultModel")}
									{(mode === "api" ? selectedProvider?.model : cliStatus?.model)
										? ` · ${mode === "api" ? selectedProvider?.model : cliStatus?.model}`
										: ""}
								</option>
								{[...new Set([...models, ...(model ? [model] : [])])].map(
									(id) => (
										<option key={id} value={id}>
											{id}
										</option>
									),
								)}
							</select>
							<label htmlFor={customId} className="block">
								{t("chatCustomModel")}
							</label>
							<div className="flex gap-1">
								<input
									id={customId}
									className="bg-background min-h-8 min-w-0 flex-1 rounded border px-2"
									value={customModel}
									maxLength={128}
									disabled={running || authBusy}
									spellCheck={false}
									autoCapitalize="none"
									onChange={(event) => setCustomModel(event.target.value)}
								/>
								<Button
									size="sm"
									variant="secondary"
									disabled={
										running ||
										!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(
											customModel.trim(),
										)
									}
									onClick={() => {
										setSelection({ mode, provider, model: customModel.trim() });
										setCustomModel("");
									}}
								>
									{t("chatApplyModel")}
								</Button>
							</div>
							<p className="text-muted-foreground">{t("chatModelHint")}</p>
							{actualModel && (
								<p data-testid="agent-chat-actual-model">
									{t("chatActualModel", { model: actualModel })}
								</p>
							)}
						</div>
					)}
				</details>
				{config === null ? (
					<p className="text-muted-foreground p-2 text-sm">…</p>
				) : !available ? (
					<div
						className="text-muted-foreground space-y-2 p-2 text-sm"
						data-testid="agent-chat-unavailable"
					>
						<p>
							{modeAvailable && cliStatus?.auth === "signed_out"
								? t("chatSignedOut")
								: t("chatCliHint")}
						</p>
						<p>{t("chatNotConfigured")}</p>
						<p>{t("chatUseMcp")}</p>
						<Button size="sm" variant="secondary" onClick={refresh}>
							{t("chatRefreshConnection")}
						</Button>
					</div>
				) : entries.length === 0 ? (
					<p className="text-muted-foreground p-2 text-sm">{t("chatEmpty")}</p>
				) : (
					entries.map((entry) => <Entry key={entry.id} entry={entry} />)
				)}
				{running && (
					<p className="text-muted-foreground px-1 text-xs" role="status">
						{t("chatWorking")}
					</p>
				)}
			</div>
			<div className="bg-background sticky bottom-0 flex items-end gap-2 border-t pb-2 pt-2">
				<Textarea
					aria-label={t("chatInput")}
					placeholder={t("chatPlaceholder")}
					value={draft}
					disabled={!available}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => {
						// Enter sends; Shift+Enter adds a line. Ignore Enter that
						// confirms Korean IME composition.
						if (
							event.key === "Enter" &&
							!event.shiftKey &&
							!event.nativeEvent.isComposing
						) {
							event.preventDefault();
							submit();
						}
					}}
					className="min-h-[44px]"
				/>
				{running ? (
					<Button
						size="icon"
						variant="destructive"
						onClick={stop}
						aria-label={t("chatStop")}
					>
						<HugeiconsIcon icon={StopIcon} />
					</Button>
				) : (
					<Button
						size="icon"
						onClick={submit}
						disabled={!available || !draft.trim()}
						aria-label={t("chatSend")}
					>
						<HugeiconsIcon icon={ArrowUp02Icon} />
					</Button>
				)}
			</div>
		</PanelView>
	);
}

/**
 * Mounted on the editor page: a different project (or leaving the editor)
 * cancels any run and starts a fresh conversation, so edits never land in
 * the wrong project.
 */
export function AgentChatSession({ projectId }: { projectId: string }) {
	useEffect(() => {
		const store = useAgentChatStore.getState();
		if (store.projectId !== projectId) store.reset(projectId);
		return () => useAgentChatStore.getState().reset(null);
	}, [projectId]);
	return null;
}
