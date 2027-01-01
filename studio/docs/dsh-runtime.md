# DSH Game Studio Runtime Guide

A concise guide for a workspace initialized by DSH Game Studio, an AI-assisted game development
studio for DeepSeek Harness. It combines workflows adapted from Claude Code Game Studios v1.3.0,
awesome-gamedev-agent-skills and opengame with native DSH capabilities and a foundation for
independent features.

## What is in the workspace

- `project.yaml` — project configuration: engine, modes, stage, naming and commands. Created from
  the studio template when absent. Personal overrides go in `project.local.yaml` (gitignored).
- `AGENTS.md` — the project's instruction file when present. DSH does not expand `@` imports;
  the always-on studio rules are merged in `.dsh/docs/studio-rules.md`. `/setup-engine` updates the
  engine reference line in `AGENTS.md` when the file exists and reports when it does not.
- `.dsh/skills/<name>/SKILL.md` — 163 skills with their references and contracts. Invoke one with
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
- `.dsh/awesome/` and `.dsh/opengame/` — adapted reference catalog metadata, trigger evals,
  provenance and offline runtime kits. The `router` skill routes requests across all catalogs.

## Config resolution

Run the CLI from the project root before acting on settings:

```bash
node .dsh/scripts/game-studio.mjs config resolve --keys review_mode,automation,workflow
```

On success it exits 0 and prints one `key: value (source)` line per key, for example
`review_mode: lean (rigor:standard)`. Usage errors such as an unknown requested key exit 2. Use
the printed value as-is. An inline `--review` flag on a skill overrides `review_mode` for that
run. If the command fails or prints nothing for a key, use the defaults in
`config-resolution.md` and say the settings could not be read. Skills never pre-execute
commands: when a skill shows a command in a fenced block and says to run it first, run it with
the shell tool before continuing.

Useful related commands: `config get <path>` prints the raw resolved value; `config validate`
reports unknown keys, wrong shapes, invalid enums and out-of-range values; `config explain <path>`
shows each precedence candidate and the winner; `config resolve-code-root` prints the game code
root or reports why it is unresolved; `config rigor` prints the current rigor level. Add `--json`
to any of these commands for machine-readable output.

Game verification commands are available after initialization:

```bash
node .dsh/scripts/game-studio.mjs game check prototypes/my-game --json
node .dsh/scripts/game-studio.mjs game provenance prototypes/my-game --write --json
node .dsh/scripts/game-studio.mjs qa triggers --scope workspace --json
```

`game check` validates the browser-game contract offline (entry point, local assets, external
dependencies, ad-SDK rules, `window.__omGame.runSelfTests`, `game.json`, `tuning.json`).
`game provenance` computes sha256 hashes and, with `--write`, updates `provenance.json` atomically.
`qa triggers` validates the adapted trigger-eval coverage without calling a model.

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
- Active native checks include the read guard; commit JSON validation and commit warnings; write,
  registry, asset and skill-change advisories; protected-branch and release reminders; unsafe
  shell and secret-path denials; root turn-end checkpoint archiving; compaction markers; and
  bounded git/config/checkpoint/gap orientation in workspace context. Advisories are appended to
  the model-visible result after a successful call; blocking checks run before dispatch.
- Guard decision auditing is opt-in: set `features.guard_audit` to `on`, `true`, `yes` or `1` in
  `project.yaml` (or set `DSH_GAME_STUDIO_GUARD_AUDIT`) to append bounded JSON Lines records to
  `production/session-logs/guard-audit.jsonl`. The default is off; the file rotates once at
  256 KiB and logging failures never change a tool result. See `effects-map.md` for the key.
- No upstream-runtime subagent types, per-agent model pinning, permission modes, Windows toast
  notifications or statusline JSON protocol. DSH owns notifications and status display. Do not
  follow instructions that assume removed upstream mechanisms.
- The adapted QA harness is bundled at `.dsh/qa/`: catalog, rubric, 124 specs and templates.
  `/skill-test` and `/skill-improve` use its native Node CLI through
  `node .dsh/scripts/game-studio.mjs qa ...`. Static and audit checks are deterministic; spec and
  category review are semantic reads of written instructions, not runtime proof. History is saved
  only under `.dsh/qa-state/` after approval and survives `init --refresh`. The packaged QA
  catalog, rubric and specs carry their upstream MIT attribution in `.dsh/qa/ATTRIBUTION.md`.
- Initialization installs baseline engine references under `docs/engine-reference/` plus the
  architecture/TR registries and workflow guides under `docs/`, and directory guidance under
  `design/AGENTS.md` and `src/AGENTS.md`. Existing project files are never overwritten.
  `/setup-engine` verifies or refreshes the chosen engine's references in place.
