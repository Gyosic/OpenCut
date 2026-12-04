"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { createDefaultAgentToolRegistry } from "@/agent";
import { Button } from "@/components/ui/button";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { stylePresets } from "../library";

const noPresets: never[] = [];

/**
 * Save the selected clip's style or apply a saved one to the selection
 * (T5.5, D-040). Uses the same tools as the AI, so rules and undo match.
 */
export function StylePresetsSection({ clipIds }: { clipIds: string[] }) {
	const editor = useEditor();
	const { t } = useI18n();
	const id = useId();
	const library = stylePresets();
	const presets = useSyncExternalStore(
		library.subscribe,
		library.list,
		() => noPresets,
	);
	const [name, setName] = useState("");
	const [chosen, setChosen] = useState("");
	const [message, setMessage] = useState<{
		text: string;
		error?: boolean;
	} | null>(null);
	const selected = presets.find((preset) => preset.id === chosen) ?? presets[0];
	const run = (tool: string, input: Record<string, unknown>, done: string) => {
		const result = createDefaultAgentToolRegistry().execute({
			editor,
			call: { name: tool, input },
		});
		setMessage(
			result.ok
				? {
						text:
							tool === "apply_style_preset" && result.changed === false
								? t("stylePresetUnchanged")
								: done,
					}
				: { text: result.error.message, error: true },
		);
		return result.ok;
	};
	return (
		<Section collapsible sectionKey="style-presets" defaultOpen={false}>
			<SectionHeader>
				<SectionTitle>{t("stylePresets")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<div className="space-y-3" data-testid="style-presets">
					<p className="text-muted-foreground text-xs">
						{t("stylePresetsHint")}
					</p>
					{clipIds.length === 1 && (
						<form
							className="flex gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (
									run(
										"save_style_preset",
										{ clipId: clipIds[0], name: name.trim() },
										t("stylePresetSaved"),
									)
								)
									setName("");
							}}
						>
							<label className="sr-only" htmlFor={`${id}-name`}>
								{t("stylePresetName")}
							</label>
							<input
								id={`${id}-name`}
								className="bg-background min-w-0 flex-1 rounded border px-2 text-xs"
								placeholder={t("stylePresetName")}
								maxLength={60}
								required
								value={name}
								onChange={(event) => setName(event.target.value)}
							/>
							<Button type="submit" size="sm" variant="outline">
								{t("stylePresetSave")}
							</Button>
						</form>
					)}
					{presets.length === 0 ? (
						<p className="text-muted-foreground text-xs">
							{t("stylePresetNone")}
						</p>
					) : (
						<div className="space-y-2">
							<label className="block text-xs" htmlFor={`${id}-preset`}>
								{t("stylePresetChoose")}
								<select
									id={`${id}-preset`}
									className="bg-background mt-1 w-full rounded border p-2"
									value={selected?.id ?? ""}
									onChange={(event) => setChosen(event.target.value)}
								>
									{presets.map((preset) => (
										<option key={preset.id} value={preset.id}>
											{preset.name} ({Object.keys(preset.groups).join(", ")})
										</option>
									))}
								</select>
							</label>
							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									size="sm"
									disabled={!selected}
									onClick={() =>
										selected &&
										run(
											"apply_style_preset",
											{ preset: selected.id, clipIds },
											t("stylePresetApplied"),
										)
									}
								>
									{clipIds.length > 1
										? t("stylePresetApplySelected")
										: t("stylePresetApply")}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									disabled={!selected}
									onClick={() =>
										selected &&
										run("delete_style_preset", { preset: selected.id }, "")
									}
								>
									{t("stylePresetDelete")}
								</Button>
							</div>
						</div>
					)}
					{message?.text && (
						<p
							role={message.error ? "alert" : "status"}
							className={message.error ? "text-destructive text-xs" : "text-xs"}
						>
							{message.text}
						</p>
					)}
				</div>
			</SectionContent>
		</Section>
	);
}
