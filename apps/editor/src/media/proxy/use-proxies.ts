"use client";

import { useSyncExternalStore } from "react";
import { useEditor } from "@/editor/use-editor";
import { proxies } from "./proxy-manager";

/** Proxy manager of this editor plus its live snapshot (T6.3). */
export function useProxies() {
	const editor = useEditor();
	const manager = proxies({ editor });
	const snapshot = useSyncExternalStore(
		manager.subscribe,
		manager.getSnapshot,
		manager.getSnapshot,
	);
	return { manager, snapshot };
}
