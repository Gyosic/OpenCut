"use client";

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
import type { AgentBridgeState } from "./client";

const CONNECTION_TEXT: Record<
	AgentBridgeState,
	{ label: string; detail: string }
> = {
	connected: {
		label: "Connected",
		detail: "MCP clients (Claude Code, Claude Desktop, Codex) edit this tab.",
	},
	connecting: {
		label: "Connecting…",
		detail: "Waiting for the local server. It reconnects automatically.",
	},
	superseded: {
		label: "Another tab is connected",
		detail: "AI edits go to the editor tab opened most recently.",
	},
	closed: {
		label: "Not connected",
		detail: "The AI bridge is off in this tab.",
	},
};

const DOT_CLASS: Record<AgentBridgeState, string> = {
	connected: "bg-emerald-500",
	connecting: "bg-amber-400 animate-pulse",
	superseded: "bg-amber-400",
	closed: "bg-muted-foreground/50",
};

function formatTime({ at }: { at: number }): string {
	return new Date(at).toLocaleTimeString([], {
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

/** Header button showing the MCP bridge state and recent AI activity. */
export function AgentStatusPopover() {
	const connection = useAgentBridgeStore((state) => state.connection);
	const activity = useAgentBridgeStore((state) => state.activity);
	const reconnect = useAgentBridgeStore((state) => state.reconnect);
	const [config, setConfig] = useState<AgentConfigResponse | null>(null);

	const onOpenChange = (open: boolean) => {
		if (!open || config) return;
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
					aria-label={`AI agent: ${text.label}`}
					data-agent-connection={connection}
				>
					<span className={cn("size-2 rounded-full", DOT_CLASS[connection])} />
					<span className="text-sm">AI</span>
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
							{text.label}
						</h3>
					</div>
					<p className="text-muted-foreground text-xs">{text.detail}</p>
					{connection !== "connected" && (
						<Button size="sm" variant="secondary" onClick={reconnect}>
							Use this tab
						</Button>
					)}
					{connection === "connected" && (
						<p className="text-muted-foreground text-xs">
							Register once: <code className="text-[0.7rem]">bun run mcp</code>{" "}
							as a stdio MCP server (docs/MCP_SETUP.md).
						</p>
					)}
				</section>

				<section className="border-b p-3">
					<div className="mb-2 flex items-baseline justify-between">
						<h3 className="text-sm font-medium">Recent AI activity</h3>
						{edits > 0 && (
							<span className="text-muted-foreground text-xs">
								Ctrl+Z undoes the last edit
							</span>
						)}
					</div>
					{activity.length === 0 ? (
						<p className="text-muted-foreground text-xs">
							No AI activity in this tab yet.
						</p>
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
										{formatTime({ at: entry.at })}
									</span>
								</li>
							))}
						</ul>
					)}
				</section>

				<section className="p-3">
					<h3 className="mb-1 text-sm font-medium">API providers</h3>
					<p
						className="text-muted-foreground text-xs"
						data-testid="agent-providers"
					>
						{config === null
							? "…"
							: config.providers.length === 0
								? "None configured (optional; MCP needs no API key)."
								: config.providers
										.map((provider) => `${provider.id} · ${provider.model}`)
										.join(", ")}
					</p>
				</section>
			</PopoverContent>
		</Popover>
	);
}
