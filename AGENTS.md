# AGENTS.md

AI Native Video Editor: a fork of OpenCut where manual editing and an AI
agent share one project state and one command system. Read this file first,
then the docs below, before changing anything.

## Where things are

- `apps/editor/`: **the product.** The OpenCut classic web editor (Next.js 16,
  React 19, TypeScript), restored from history `d6622dc6` (docs/DECISIONS.md D-001).
- `apps/editor/src/agent/`: AI agent tool layer (registry, transactions, tools).
- `apps/web`, `apps/desktop`, `apps/api`, `crates/`: upstream OpenCut rewrite
  scaffolds. Kept as-is for upstream merges. Do not develop features there.
- `docs/`: project memory. Keep it current: a new session must be able to
  continue from it.

| Doc | Read it for |
|---|---|
| `docs/PROGRESS.md` | what was done last and what is next (**start here**) |
| `docs/USER_GUIDE.md` | end-user guide (Korean): local install/run, features, backup, AI, troubleshooting |
| `docs/TASKS.md` | task ids, status, dependencies |
| `docs/FEATURE_MATRIX.md` | per-requirement status (IMPLEMENTED/PARTIAL/MISSING/BROKEN/UNVERIFIED) |
| `docs/ARCHITECTURE.md`, `docs/AI_AGENT_DESIGN.md`, `docs/EDITING_COMMANDS.md`, `docs/DATA_MODEL.md` | design |
| `docs/PROJECT_BACKUP.md` | project and media backup/restore usage, file format, limitations |
| `docs/PERFORMANCE.md` | performance baseline, how to run `bun run test:perf`, measurement method |
| `docs/MCP_SETUP.md` | connecting Claude Desktop/Code or Codex to the editor over MCP (no API key) |
| `docs/DECISIONS.md` | why things are the way they are; add an entry for every significant decision |
| `docs/KNOWN_ISSUES.md`, `docs/TEST_PLAN.md`, `docs/PRD.md`, `docs/REPOSITORY_AUDIT.md` | issues, verification, requirements, audit |

The original requirements prompt (`writing-block.md`) and resume prompt
(`continue-promt.md`) are the user's local, untracked files; do not commit them.
The app runs locally only (no desktop packaging, D-009).

## Commands (run in `apps/editor`)

```sh
bun install
bun run typecheck      # tsc
bun test               # unit + headless EditorCore integration tests
bun run test:e2e       # Playwright E2E in system Chrome (builds and starts the app)
bun run test:perf      # opt-in performance baseline (long media, many clips), docs/PERFORMANCE.md
bunx biome lint src    # lint (0 errors required)
bun run build          # must pass with NO env vars set (local-first)
bun run dev            # http://localhost:3000
bun run mcp            # stdio MCP server (launched by an MCP client, docs/MCP_SETUP.md)
bun run agent:tools    # regenerate MCP tool definitions after changing agent tools
```

Moon equivalents: `moon run editor:typecheck|test|lint|build|dev`.

## Rules

1. **All timeline changes go through Commands** (`src/commands/`) via
   `editor.command.execute`. UI and AI use the same path. Never mutate scene
   state directly from UI or agent code.
2. **Agent tools** (`src/agent/tools/`): validate with zod, resolve ids with
   `requireElement`/`requireTrack`, mutate only via `tx.run(new XxxCommand())`,
   throw `AgentToolError` with a code for failures and `AgentNoChange` for valid
   no-ops. Every tool needs tests for success, failure code and undo
   (see docs/EDITING_COMMANDS.md §4).
3. Non-destructive: never write to source media. Local-first: no feature may
   require an external service or API key unless it is an optional AI provider.
4. Never put API keys in client code, logs or project data (docs/DECISIONS.md D-005).
5. Dependencies are pinned (D-002). Upgrade one at a time and verify. Check
   licenses: no GPL/AGPL; LGPL only dynamically linked; respect MPL per file.
6. Storage schema changes need a new migration version, transformer and test
   (`src/services/storage/migrations/`).
7. Do not report a test as passing unless it ran. Record unverified work as
   UNVERIFIED in the feature matrix.
8. After each task: run typecheck, test, lint and build; update PROGRESS, TASKS,
   FEATURE_MATRIX and, where relevant, DECISIONS and KNOWN_ISSUES; commit.
9. Never push, force-push, `reset --hard`, pay for services or upload user
   media without explicit user approval.

## Code conventions (from OpenCut classic)

- Read components before using them; they may already apply classes.
- Function signatures default to **one destructured object parameter** so call
  sites name their arguments and shapes can evolve:
  `formatTime({ seconds, fps })`, not `formatTime(30, 24)`. Exception: type
  predicates (`element is VideoElement`).
- Biome formatting: tabs, double quotes.
