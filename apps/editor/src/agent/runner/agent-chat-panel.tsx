"use client";

import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	ArrowUp02Icon,
	Delete02Icon,
	StopIcon,
} from "@hugeicons/core-free-icons";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/provider";
import type { MessageKey } from "@/i18n/messages";
import { cn } from "@/utils/ui";
import type { AgentConfigResponse } from "../llm/types";
import { type ChatEntry, type ChatMode, useAgentChatStore } from "./chat-store";

const MODE_TEXT: Record<ChatMode, MessageKey> = {
	api: "chatModeApi",
	cli: "chatModeCli",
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

function useAgentConfig(): AgentConfigResponse | null | "error" {
	const [config, setConfig] = useState<AgentConfigResponse | null | "error">(
		null,
	);
	useEffect(() => {
		let active = true;
		fetch("/api/agent/config")
			.then((response) => response.json() as Promise<AgentConfigResponse>)
			.then((body) => active && setConfig(body))
			.catch(() => active && setConfig("error"));
		return () => {
			active = false;
		};
	}, []);
	return config;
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
	const config = useAgentConfig();
	const { entries, running, send, stop, reset, mode, setMode } =
		useAgentChatStore();
	const [draft, setDraft] = useState("");
	const loaded = config !== null && config !== "error";
	const modes: ChatMode[] = loaded
		? [
				...(config.available ? (["api"] as const) : []),
				...(config.cli?.available ? (["cli"] as const) : []),
			]
		: [];
	const firstMode = modes[0];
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

	const available = modeAvailable;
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
					{modes.length > 1 ? (
						<select
							aria-label={t("chatMode")}
							className="bg-background h-7 rounded-md border px-1 text-xs"
							value={mode}
							disabled={running}
							onChange={(event) => setMode(event.target.value as ChatMode)}
						>
							{modes.map((option) => (
								<option key={option} value={option}>
									{t(MODE_TEXT[option])}
								</option>
							))}
						</select>
					) : (
						available && (
							<span
								className="text-muted-foreground text-xs"
								data-testid="agent-chat-mode"
							>
								{t(MODE_TEXT[mode])}
							</span>
						)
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
				{config === null ? (
					<p className="text-muted-foreground p-2 text-sm">…</p>
				) : !available ? (
					<div
						className="text-muted-foreground space-y-2 p-2 text-sm"
						data-testid="agent-chat-unavailable"
					>
						<p>{t("chatCliHint")}</p>
						<p>{t("chatNotConfigured")}</p>
						<p>{t("chatUseMcp")}</p>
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
