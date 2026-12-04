import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { MediaAnalysis } from "@/project/types";

/** Replace the project's saved content analyses (T5.3); undo restores them. */
export class SetProjectAnalysesCommand extends Command {
	private saved: {
		analyses: MediaAnalysis[] | undefined;
		updatedAt: Date;
	} | null = null;

	constructor(private readonly analyses: MediaAnalysis[]) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const project = editor.project.getActive();
		if (!project) return;
		this.saved = {
			analyses: project.analyses,
			updatedAt: project.metadata.updatedAt,
		};
		editor.project.setActiveProject({
			project: {
				...project,
				analyses: this.analyses,
				metadata: { ...project.metadata, updatedAt: new Date() },
			},
		});
		editor.save.markDirty();
	}

	undo(): void {
		if (!this.saved) return;
		const editor = EditorCore.getInstance();
		const project = editor.project.getActive();
		if (!project) return;
		editor.project.setActiveProject({
			project: {
				...project,
				analyses: this.saved.analyses,
				metadata: { ...project.metadata, updatedAt: this.saved.updatedAt },
			},
		});
		editor.save.markDirty();
	}
}
