import { z } from "zod";
import { type StylePreset, stylePresetSchema } from "./style-presets";

const STORAGE_KEY = "opencut-style-presets-v1";
export const MAX_STYLE_PRESETS = 50;

type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

function memoryStorage(): KeyValueStorage {
	const values = new Map<string, string>();
	return {
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => {
			values.set(key, value);
		},
	};
}

/**
 * The user's style presets, shared by every project in this browser
 * (T5.5, D-040). Not project data: not in undo history or backups.
 */
export class StylePresetLibrary {
	private cache: StylePreset[] | null = null;
	private listeners = new Set<() => void>();

	constructor(private readonly storage: KeyValueStorage = memoryStorage()) {}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	/** Valid presets only; a corrupt entry is skipped, not fatal. */
	list = (): StylePreset[] => {
		if (this.cache) return this.cache;
		let presets: StylePreset[] = [];
		try {
			const raw = JSON.parse(this.storage.getItem(STORAGE_KEY) ?? "[]");
			if (Array.isArray(raw))
				presets = raw.flatMap((item) => {
					const parsed = stylePresetSchema.safeParse(item);
					return parsed.success ? [parsed.data] : [];
				});
		} catch {
			presets = [];
		}
		this.cache = presets;
		return presets;
	};

	find({ idOrName }: { idOrName: string }): StylePreset | undefined {
		const key = idOrName.trim().toLowerCase();
		return this.list().find(
			(preset) => preset.id === idOrName || preset.name.toLowerCase() === key,
		);
	}

	/** Saving under an existing name replaces that preset (keeps its id). */
	save({ preset }: { preset: StylePreset }): {
		preset: StylePreset;
		replaced: boolean;
	} {
		const presets = this.list();
		const existing = presets.find(
			(item) => item.name.toLowerCase() === preset.name.toLowerCase(),
		);
		if (!existing && presets.length >= MAX_STYLE_PRESETS)
			throw new RangeError(
				`At most ${MAX_STYLE_PRESETS} style presets; delete one first`,
			);
		const saved = existing ? { ...preset, id: existing.id } : preset;
		this.write(
			existing
				? presets.map((item) => (item.id === existing.id ? saved : item))
				: [...presets, saved],
		);
		return { preset: saved, replaced: Boolean(existing) };
	}

	remove({ id }: { id: string }): boolean {
		const presets = this.list();
		if (!presets.some((preset) => preset.id === id)) return false;
		this.write(presets.filter((preset) => preset.id !== id));
		return true;
	}

	private write(presets: StylePreset[]) {
		this.storage.setItem(
			STORAGE_KEY,
			JSON.stringify(z.array(stylePresetSchema).parse(presets)),
		);
		this.cache = null;
		for (const listener of this.listeners) listener();
	}
}

let shared: StylePresetLibrary | null = null;
/** Browser localStorage when available, memory otherwise (tests, server). */
export function stylePresets(): StylePresetLibrary {
	if (!shared) {
		let storage: KeyValueStorage | undefined;
		try {
			storage = typeof localStorage === "undefined" ? undefined : localStorage;
		} catch {
			storage = undefined;
		}
		shared = new StylePresetLibrary(storage);
	}
	return shared;
}

/** Tests only. */
export function resetStylePresets(library: StylePresetLibrary | null = null) {
	shared = library;
}
