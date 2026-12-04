import { AgentToolError } from "@/agent/errors";
import type { EditorCore } from "@/core";
import { navigateEditor } from "@/editor/navigation";

export interface ShortJob {
	id: string;
	status: "running" | "complete" | "failed";
	sourceProjectId: string;
	projectId?: string;
	result?: unknown;
	error?: { code: string; message: string };
}

export interface ShortRequest {
	keepRanges?: Array<{ start: number; end: number }>;
	fit: "contain" | "cover";
	background: "blur" | "keep";
	name?: string;
}

type ApplyResult = {
	ok: boolean;
	output?: unknown;
	error?: { code: string; message: string };
};
type Apply = (args: {
	editor: EditorCore;
	input: Omit<ShortRequest, "name">;
}) => ApplyResult | Promise<ApplyResult>;

/** Lazy: the registry imports the tools that import this module. */
const defaultApply: Apply = async (args) => {
	const { createDefaultAgentToolRegistry } = await import("@/agent");
	return createDefaultAgentToolRegistry().execute({
		editor: args.editor,
		call: { name: "make_short_format", input: args.input },
	}) as ApplyResult;
};

/**
 * Opens a project in this tab like the UI does (router → loading screen →
 * load), then waits for it. Headless (no editor route): loads directly.
 */
async function defaultOpen({
	editor,
	projectId,
}: {
	editor: EditorCore;
	projectId: string;
}) {
	if (!navigateEditor(`/editor/${projectId}`)) {
		await editor.project.loadProject({ id: projectId });
		return;
	}
	const active = () =>
		editor.project.getActiveOrNull()?.metadata.id === projectId;
	await new Promise<void>((resolve) => {
		if (active()) return resolve();
		const timer = setTimeout(() => {
			stop();
			resolve();
		}, 60_000);
		const stop = editor.project.subscribe(() => {
			if (!active()) return;
			clearTimeout(timer);
			stop();
			resolve();
		});
	});
}

/** Copy → open → reformat, so the original project is never edited (T5.6, D-041). */
export class ShortJobs {
	private jobs: ShortJob[] = [];
	private nextId = 1;
	private running: Promise<void> | null = null;

	constructor(
		private readonly options: {
			editor: EditorCore;
			duplicate?: (args: {
				projectId: string;
				name: string;
			}) => Promise<string>;
			open?: (args: { editor: EditorCore; projectId: string }) => Promise<void>;
			apply?: Apply;
		},
	) {}

	start(request: ShortRequest): ShortJob {
		const { editor } = this.options;
		const project = editor.project.getActiveOrNull();
		if (!project)
			throw new AgentToolError({
				code: "NO_PROJECT",
				message: "No project is open",
			});
		if (this.running)
			throw new AgentToolError({
				code: "CONFLICT",
				message: "A short is already being made",
			});
		const job: ShortJob = {
			id: `short-${this.nextId++}`,
			status: "running",
			sourceProjectId: project.metadata.id,
		};
		this.jobs = [...this.jobs.slice(-4), job];
		const name = request.name ?? `${project.metadata.name} (Short)`;
		const { name: _name, ...format } = request;
		this.running = (async () => {
			try {
				await editor.project.saveCurrentProject();
				const projectId = await (
					this.options.duplicate ?? this.defaultDuplicate
				)({
					projectId: project.metadata.id,
					name,
				});
				job.projectId = projectId;
				await (this.options.open ?? defaultOpen)({ editor, projectId });
				if (editor.project.getActiveOrNull()?.metadata.id !== projectId)
					throw new AgentToolError({
						code: "CONFLICT",
						message: "The copy could not be opened",
					});
				const result = await (this.options.apply ?? defaultApply)({
					editor,
					input: format,
				});
				if (!result.ok)
					throw new AgentToolError({
						code: (result.error?.code ?? "INTERNAL") as AgentToolError["code"],
						message: result.error?.message ?? "Could not reformat the copy",
					});
				await editor.project.saveCurrentProject();
				job.result = result.output;
				job.status = "complete";
			} catch (error) {
				job.status = "failed";
				job.error =
					error instanceof AgentToolError
						? { code: error.code, message: error.message }
						: {
								code: "INTERNAL",
								message: error instanceof Error ? error.message : String(error),
							};
			} finally {
				this.running = null;
			}
		})();
		return { ...job };
	}

	private defaultDuplicate = async ({
		projectId,
		name,
	}: {
		projectId: string;
		name: string;
	}) => {
		const { editor } = this.options;
		const [copy] = await editor.project.duplicateProjects({ ids: [projectId] });
		if (!copy)
			throw new AgentToolError({ code: "INTERNAL", message: "Copy failed" });
		await editor.project.renameProject({ id: copy, name });
		return copy;
	};

	get({ jobId }: { jobId: string }): ShortJob {
		const job = this.jobs.find((item) => item.id === jobId);
		if (!job)
			throw new AgentToolError({
				code: "NOT_FOUND",
				message: "Short job not found",
			});
		return { ...job };
	}

	list(): ShortJob[] {
		return this.jobs.map((job) => ({ ...job }));
	}

	async wait({ jobId }: { jobId: string }): Promise<ShortJob> {
		this.get({ jobId });
		await this.running;
		return this.get({ jobId });
	}
}

const managers = new WeakMap<EditorCore, ShortJobs>();
export function shortJobs({ editor }: { editor: EditorCore }): ShortJobs {
	let manager = managers.get(editor);
	if (!manager) {
		manager = new ShortJobs({ editor });
		managers.set(editor, manager);
	}
	return manager;
}
