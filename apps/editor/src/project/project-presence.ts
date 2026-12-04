/**
 * Tells whether the same project is open in another tab of this browser
 * (T6.4, D-045). Two tabs autosaving one project overwrite each other, so
 * the editor warns. BroadcastChannel only, nothing leaves the browser.
 */
type Message =
	| { type: "open"; projectId: string; tabId: string }
	| { type: "here"; projectId: string; tabId: string; to: string }
	| { type: "closed"; projectId: string; tabId: string };

export interface PresenceChannel {
	postMessage(message: Message): void;
	addEventListener(
		type: "message",
		listener: (event: { data: Message }) => void,
	): void;
	removeEventListener(
		type: "message",
		listener: (event: { data: Message }) => void,
	): void;
	close(): void;
}

export class ProjectPresence {
	private readonly tabId: string;
	private projectId: string | null = null;
	private others = new Set<string>();
	private listeners = new Set<() => void>();
	private channel: PresenceChannel | null;

	constructor({
		channel,
		tabId = Math.random().toString(36).slice(2),
	}: {
		channel?: PresenceChannel | null;
		tabId?: string;
	} = {}) {
		this.tabId = tabId;
		this.channel =
			channel !== undefined
				? channel
				: typeof BroadcastChannel === "undefined"
					? null
					: (new BroadcastChannel(
							"opencut-project-presence",
						) as unknown as PresenceChannel);
		this.channel?.addEventListener("message", this.onMessage);
		if (this.channel && typeof window !== "undefined") {
			window.addEventListener("pagehide", this.onPageHide);
			window.addEventListener("pageshow", this.onPageShow);
		}
	}

	/** A closing tab runs no React cleanup, so say goodbye here. */
	private onPageHide = () => {
		if (this.projectId)
			this.channel?.postMessage({
				type: "closed",
				projectId: this.projectId,
				tabId: this.tabId,
			});
	};

	/** Back from the back/forward cache: announce again. */
	private onPageShow = (event: PageTransitionEvent) => {
		if (event.persisted && this.projectId)
			this.channel?.postMessage({
				type: "open",
				projectId: this.projectId,
				tabId: this.tabId,
			});
	};

	private onMessage = ({ data }: { data: Message }) => {
		if (!this.projectId || data.projectId !== this.projectId) return;
		if (data.tabId === this.tabId) return;
		if (data.type === "open") {
			this.others.add(data.tabId);
			this.channel?.postMessage({
				type: "here",
				projectId: this.projectId,
				tabId: this.tabId,
				to: data.tabId,
			});
		} else if (data.type === "here") {
			if (data.to !== this.tabId) return;
			this.others.add(data.tabId);
		} else {
			this.others.delete(data.tabId);
		}
		this.notify();
	};

	private notify() {
		for (const listener of this.listeners) listener();
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	/** Number of other tabs that have this project open. */
	getOtherTabs = () => this.others.size;

	open({ projectId }: { projectId: string }) {
		if (this.projectId === projectId) return;
		this.close();
		this.projectId = projectId;
		this.channel?.postMessage({ type: "open", projectId, tabId: this.tabId });
	}

	close() {
		if (this.projectId)
			this.channel?.postMessage({
				type: "closed",
				projectId: this.projectId,
				tabId: this.tabId,
			});
		this.projectId = null;
		if (this.others.size > 0) {
			this.others.clear();
			this.notify();
		}
	}

	dispose() {
		this.close();
		if (typeof window !== "undefined") {
			window.removeEventListener("pagehide", this.onPageHide);
			window.removeEventListener("pageshow", this.onPageShow);
		}
		this.channel?.removeEventListener("message", this.onMessage);
		this.channel?.close();
	}
}

let shared: ProjectPresence | null = null;
export function projectPresence(): ProjectPresence {
	shared ??= new ProjectPresence();
	return shared;
}
