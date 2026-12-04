import { Command, type CommandResult } from "@/commands/base-command";
import { AgentNoChange } from "./errors";

export interface AgentTransactionScope {
	/** Execute a command as part of the transaction and return it. */
	run<TCommand extends Command>(command: TCommand): TCommand;
}

export type AgentTransactionBody = (scope: AgentTransactionScope) => void;

/**
 * Groups the commands an agent issues into one undo-history entry (D-006).
 *
 * - If the body throws, every command it already executed is undone in
 *   reverse order before the error propagates, so the CommandManager never
 *   records a half-applied edit.
 * - If the body executes no command, `AgentNoChange` is thrown so no empty
 *   history entry is created.
 * - Redo re-runs the body instead of replaying recorded commands: commands
 *   such as `SplitElementsCommand` mint fresh ids on every execute, so later
 *   steps must re-derive their targets. Redo only ever follows the matching
 *   undo, so the body sees the same starting state.
 * - Agent edits manage their own ripple explicitly, so the global ripple
 *   toggle does not shift the timeline a second time.
 */
export class AgentTransactionCommand extends Command {
	private executed: Command[] = [];

	constructor(
		private readonly options: {
			label: string;
			body: AgentTransactionBody;
		},
	) {
		super();
	}

	get label(): string {
		return this.options.label;
	}

	override get handlesRipple(): boolean {
		return true;
	}

	execute(): CommandResult | undefined {
		this.executed = [];
		let selectionResult: CommandResult | undefined;
		const scope: AgentTransactionScope = {
			run: (command) => {
				const result = command.execute();
				this.executed.push(command);
				if (result?.selection !== undefined) {
					selectionResult = result;
				}
				return command;
			},
		};

		try {
			this.options.body(scope);
		} catch (error) {
			this.rollback();
			throw error;
		}

		if (this.executed.length === 0) {
			throw new AgentNoChange();
		}
		return selectionResult;
	}

	undo(): void {
		this.rollback();
	}

	private rollback(): void {
		const errors: unknown[] = [];
		for (const command of [...this.executed].reverse()) {
			try {
				command.undo();
			} catch (error) {
				errors.push(error);
			}
		}
		this.executed = [];
		if (errors.length > 0) {
			throw new AggregateError(
				errors,
				`Rollback of "${this.options.label}" failed for ${errors.length} command(s)`,
			);
		}
	}
}
