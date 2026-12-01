"use client";

import { useI18n } from "@/i18n/provider";
import type { MessageKey, Locale } from "@/i18n/messages";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { AgentConfigResponse } from "@/agent/llm/types";
import { cn } from "@/utils/ui";
import { useAgentBridgeStore } from "./bridge-store";
import {
	EditPlansSection,
	useDraftPlanCount,
} from "@/agent/plans/edit-plans-section";
import type { AgentBridgeState } from "./client";

const CONNECTION_TEXT: Record<
	AgentBridgeState,
	{ label: MessageKey; detail: MessageKey }
> = {
	connected: { label: "connected", detail: "connectedDetail" },
	connecting: { label: "connecting", detail: "connectingDetail" },
	superseded: { label: "superseded", detail: "supersededDetail" },
	closed: { label: "closed", detail: "closedDetail" },
};

const DOT_CLASS: Record<AgentBridgeState, string> = {
	connected: "bg-emerald-500",
	connecting: "bg-amber-400 animate-pulse",
	superseded: "bg-amber-400",
	closed: "bg-muted-foreground/50",
};

function formatTime({ at, locale }: { at: number; locale: Locale }): string {
	return new Date(at).toLocaleTimeString(locale, {
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

/** Header button showing the MCP bridge state and recent AI activity. */
export function AgentStatusPopover() {
	const { t, locale } = useI18n();
	const connection = useAgentBridgeStore((state) => state.connection);
	const lastClientName = useAgentBridgeStore((state) => state.lastClientName);
	const activity = useAgentBridgeStore((state) => state.activity);
	const reconnect = useAgentBridgeStore((state) => state.reconnect);
	const [config, setConfig] = useState<AgentConfigResponse | null>(null);
	const draftPlans = useDraftPlanCount();

	const onOpenChange = (open: boolean) => {
		if (!open) return;
		fetch("/api/agent/config")
			.then((response) => response.json() as Promise<AgentConfigResponse>)
			.then(setConfig)
			.catch(() => setConfig(null));
	};

	const text = CONNECTION_TEXT[connection];
	const edits = activity.filter((entry) => entry.changed).length;

	return (
		<Popover onOpenChange={onOpenChange}>
			<PopoverTrigger asChild>
				<Button
					variant="ghost"
					size="sm"
					className="gap-2 px-2"
					aria-label={`${t("aiAgent")}: ${t(text.label)}${
						draftPlans > 0
							? ` · ${t("planPending", { count: draftPlans })}`
							: ""
					}`}
					data-agent-connection={connection}
					data-agent-draft-plans={draftPlans}
				>
					<span className={cn("size-2 rounded-full", DOT_CLASS[connection])} />
					<span className="text-sm">AI</span>
					{draftPlans > 0 && (
						<span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[10px] leading-4">
							{draftPlans}
						</span>
					)}
				</Button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-80 p-0">
				<section className="space-y-2 border-b p-3">
					<div className="flex items-center gap-2">
						<span
							className={cn("size-2 rounded-full", DOT_CLASS[connection])}
						/>
						<h3
							className="text-sm font-medium"
							data-testid="agent-connection-label"
						>
							{t(text.label)}
						</h3>
					</div>
					<p className="text-muted-foreground text-xs">{t(text.detail)}</p>
					{connection !== "connected" && (
						<Button size="sm" variant="secondary" onClick={reconnect}>
							{t("useTab")}
						</Button>
					)}
					{connection === "connected" && (
						<p className="text-muted-foreground text-xs">{t("mcpSetup")}</p>
					)}
				</section>

				<section className="border-b p-3 text-xs">
					<p data-testid="agent-last-client">
						{t("chatLastClient", {
							name: lastClientName ?? t("chatUnknownClient"),
						})}
					</p>
					<p className="text-muted-foreground mt-1">
						{t("chatExternalModelHint")}
					</p>
					{config && (
						<p className="mt-2 break-all">
							{[
								config.cli?.available
									? `Claude CLI · ${config.cli.account?.email ?? ""} · ${t(config.cli.auth === "authenticated" ? "chatAuthenticated" : "chatAuthUnknown")}`
									: null,
								config.codex?.available
									? `Codex CLI · ${config.codex.account?.email ?? ""} · ${t(config.codex.auth === "authenticated" ? "chatAuthenticated" : "chatAuthUnknown")}`
									: null,
							]
								.filter(Boolean)
								.join(" / ")}
						</p>
					)}
				</section>
				<EditPlansSection />

				<section className="border-b p-3">
					<div className="mb-2 flex items-baseline justify-between">
						<h3 className="text-sm font-medium">{t("recentActivity")}</h3>
						{edits > 0 && (
							<span className="text-muted-foreground text-xs">
								{t("undoHint")}
							</span>
						)}
					</div>
					{activity.length === 0 ? (
						<p className="text-muted-foreground text-xs">{t("noActivity")}</p>
					) : (
						<ul
							className="max-h-48 space-y-1 overflow-y-auto"
							data-testid="agent-activity"
						>
							{activity.map((entry) => (
								<li key={entry.id} className="flex items-center gap-2 text-xs">
									<span
										className={cn(
											"size-1.5 shrink-0 rounded-full",
											entry.ok
												? entry.changed
													? "bg-emerald-500"
													: "bg-sky-400"
												: "bg-red-500",
										)}
									/>
									<span className="min-w-0 flex-1 truncate font-mono">
										{entry.label}
									</span>
									{!entry.ok && (
										<span className="text-red-500">{entry.errorCode}</span>
									)}
									<span className="text-muted-foreground shrink-0">
										{formatTime({ at: entry.at, locale })}
									</span>
								</li>
							))}
						</ul>
					)}
				</section>

				<section className="p-3">
					<h3 className="mb-1 text-sm font-medium">{t("apiProviders")}</h3>
					<p
						className="text-muted-foreground text-xs"
						data-testid="agent-providers"
					>
						{config === null
							? "…"
							: config.providers.length === 0
								? t("noProviders")
								: config.providers
										.map((provider) => `${provider.id} · ${provider.model}`)
										.join(", ")}
					</p>
				</section>
			</PopoverContent>
		</Popover>
	);
}
