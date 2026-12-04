"use client";

import { useI18n } from "@/i18n/provider";
import { useProxies } from "./use-proxies";

/** Small status label on a video tile: queued, n%, ready or failed. */
export function ProxyBadge({ mediaId }: { mediaId: string }) {
	const { t } = useI18n();
	const { snapshot } = useProxies();
	const state = snapshot.states.get(mediaId);
	if (!state) return null;
	const label =
		state.status === "ready"
			? t("proxyReady")
			: state.status === "queued"
				? t("proxyQueued")
				: state.status === "generating"
					? t("proxyGenerating", { percent: Math.round(state.progress * 100) })
					: t("proxyFailed");
	return (
		<div
			className={`absolute top-1 left-1 rounded px-1 text-[10px] text-white ${
				state.status === "failed" ? "bg-destructive" : "bg-black/70"
			}`}
			data-testid="proxy-badge"
			data-status={state.status}
			title={state.status === "failed" ? state.error : undefined}
		>
			{label}
		</div>
	);
}
