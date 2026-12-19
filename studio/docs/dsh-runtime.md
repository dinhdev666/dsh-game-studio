# DSH Game Studio Runtime Guide

A concise guide for a workspace initialized by DSH Game Studio, an AI-assisted game development
studio for DeepSeek Harness. It combines workflows adapted from Claude Code Game Studios v1.3.0
with native DSH capabilities and a foundation for independent features.

## What is in the workspace

- `project.yaml` — project configuration: engine, modes, stage, naming and commands. Created from
  the studio template when absent. Personal overrides go in `project.local.yaml` (gitignored).
- `AGENTS.md` — the project's instruction file when present. DSH does not expand `@` imports;
  the always-on studio rules are merged in `.dsh/docs/studio-rules.md`. `/setup-engine` updates the
  engine reference line in `AGENTS.md` when the file exists and reports when it does not.
- `.dsh/skills/<name>/SKILL.md` — 78 skills with their references and contracts. Invoke one with
  DSH's skill tool or its slash command. Read `.dsh/docs/skills-reference.md` for the catalog.
- `.dsh/agents/<name>.md` — 49 role cards. They are prompts for delegation, not auto-loaded
  agents. See `.dsh/agents/README.md`.
- `.dsh/rules/<name>.md` — 14 path-scoped rules. Their `paths:` globs are preserved for the native
  studio guardrails; `.dsh/rules/INDEX.md` maps each rule to its globs.
- `.dsh/docs/` — guides, templates and upstream-only reference pages. Start with
  `studio-rules.md` (the merged always-on rules) and `dsh-differences.md`.
- `.dsh/scripts/` — deterministic helper scripts copied from upstream and adapted. Run them with
  `bash .dsh/scripts/<name>.sh` where a skill calls them. They are not hooks.
- `.dsh/engines/` and `.dsh/genres/` — engine tables, Web starter assets and genre sheets.
- `.dsh/scripts/game-studio.mjs` — the Node runtime CLI installed by workspace initialization.

## Config resolution

Run the CLI from the project root before acting on settings:

```bash
node .dsh/scripts/game-studio.mjs config resolve --keys review_mode,automation,workflow
```

It always exits 0 and prints one `key: value (source)` line per key, for example
`review_mode: lean (rigor:standard)`. Use the printed value as-is. An inline `--review` flag on a
skill overrides `review_mode` for that run. If the command fails or prints nothing for a key, use
the defaults in `config-resolution.md` and say the settings could not be read. Skills never
pre-execute commands: when a skill shows a command in a fenced block and says to run it first,
run it with the shell tool before continuing.

Useful related commands: `config get <path>` prints the raw resolved value; `config resolve-code-root`
prints the game code root or reports why it is unresolved; `rigor` prints the current rigor level.

## Working in a session

- Ask the user with `ask_user_question`. Inside a subagent it is unavailable: return the question
  to the caller and end your turn.
- Delegate by reading the role card and passing it as the prompt to `subagent`,
  `subagent_fork` or workflow `agent()`. The caller decides tools and model; cards pin neither.
- Follow the collaboration protocol in `studio-rules.md`: propose, show drafts, ask before writes.
  Appends to `production/session-state/active.md`, agent memory and a subagent's named new
  artifact are the documented exceptions.
- Keep state in files. `production/session-state/active.md` is the checkpoint; read it first after
  compaction or a new session. `production/session-logs/` and `.dsh/agent-memory/` are local and
  gitignored.
- The shell tool is `bash` on POSIX. On Windows it is `pwsh`: translate shell syntax, and use the
  Node CLI when a POSIX helper cannot run. The helper scripts themselves expect bash.

## Guardrails and limitations

- Studio guardrails are native TypeScript checks provided by the DSH runtime. They replace the
  upstream Bash hooks; exact behavior is documented in the project README. Upstream hook pages in
  `.dsh/docs/hooks-reference*` are historical reference only.
- No upstream-runtime subagent types, no per-agent model pinning, no upstream permission modes and no upstream
  session-start/stop hooks. Do not follow instructions that assume them.
- The upstream `studio-tests/` QA harness is not bundled. `/skill-test` and `/skill-improve` are
  adapted to work without it and say so when a spec or rubric is unavailable.
- Reference docs under `docs/engine-reference/` are created by `/setup-engine` in the game project;
  they are not part of this runtime pack.
