# How DSH Game Studio Differs from Upstream

DSH Game Studio is an independent, AI-assisted game development studio for DeepSeek Harness.
Its foundation adapts Claude Code Game Studios v1.3.0 (MIT, Copyright (c) 2026 Donchitos):
[Donchitos/Claude-Code-Game-Studios](https://github.com/Donchitos/Claude-Code-Game-Studios).
It also adapts skills and routing material from awesome-gamedev-agent-skills
(Apache-2.0) and game-production and publishing material from opengame (Apache-2.0).
DSH Game Studio is not affiliated with or endorsed by upstream. The adapted workflows, role
cards, rules, templates and helper scripts keep their upstream meaning where DSH can express it.
Native DSH capabilities and original features are developed by this project on its own release
cycle. This page lists every place where the adapted runtime contract differs from upstream.

## Skills: native provider and workspace copy

- Skills are served by the DSH native skill provider from the installed plugin, and an initialized
  workspace also receives a copy under `.dsh/skills/<name>/`. Both trees come from `studio/skills`.
- Each `SKILL.md` keeps only DSH-relevant frontmatter: `name`, `description`, optional
  `whenToUse`, `user-invocable`, `disable-model-invocation` and optional `metadata`. Upstream
  Claude-only keys such as `argument-hint`, `allowed-tools` and `model` are dropped.
- DSH does not pre-execute bang-tick command lines embedded in a skill body. Every upstream
  pre-execute line became an explicit English instruction with a fenced `bash` command. Run that command with the
  shell tool before continuing and use its output as the skill directs.
- `$ARGUMENTS` and upstream `argument-hint` wording became plain English: the arguments are the
  text supplied with the command.
- `Skill(name)` references became instructions to invoke the named skill through DSH's skill tool
  or to ask the user to run its slash command. There are no Claude subagent types, task-list
  tools or Claude permission grants in the generated skills.

## Reference catalog and routing

- The packaged catalog holds 163 skills: 78 adapted from Claude Code Game Studios, 82 plus the
  `router` from awesome-gamedev-agent-skills, and `opengame-game` and `opengame-publish` from
  opengame. All live flat under `studio/skills/<name>/` and are served by the native DSH skill
  provider. awesome and opengame trigger/routing data and provenance live under
  `.dsh/awesome/` and `.dsh/opengame/`.
- DSH has no SessionStart hook to open a router automatically. The `router` skill is available
  from the catalog, and workspace context points game-development requests at it. Use it when a
  request spans engines, disciplines, genres or workflows.
- Reference scripts are bundled beside their skills under `.dsh/skills/<name>/scripts/`. The
  Game Loop journal helper is a native Node port (`game_loop.mjs`); Python 3.10+ is required only
  for the optional Python checkers, and the browser playtest runner requires a project-local
  Playwright installation. Channel publishing is a manual handoff: DSH never publishes on its own.
- Native verification commands replace opengame's hosted game service:
  `node .dsh/scripts/game-studio.mjs game check [DIR] [--strict] [--json]` checks the browser-game
  contract, offline dependencies, ad-SDK rules, self-test hook, `game.json` and `tuning.json`;
  `game provenance [DIR] [--write] [--json]` writes or verifies `provenance.json` hashes.

## Role cards instead of Claude subagent types

- `studio/agents/<name>.md` holds all 49 role cards. They are prompts, not auto-loaded agents.
  Read the card and pass it to DSH's `subagent` tool, `subagent_fork`, or the workflow `agent()`
  helper. `.dsh/agents/README.md` states the convention.
- `subagent_type: <name>` references were rewritten to name the matching role card and its path.
  There is no registry of Claude subagent types to select from.
- Role cards carry only `name` and `description` in frontmatter. Upstream `tools`, `model`,
  `maxTurns`, `memory`, `skills`, `disallowedTools` and `isolation` grants are not configuration
  in DSH. What a subagent may do is decided by the caller and the DSH runtime, not by the card.
- `ask_user_question` is not available inside subagents. A role card that needs a decision returns
  the question to its caller; the caller puts it to the user.

## No per-agent or per-skill model pinning

Upstream assigned `model: haiku | sonnet | opus | inherit` to skills and agents. DSH Game Studio
does not pin a model on a skill or a role card. Work runs on the model the session or the caller
chooses. `.dsh/docs/model-tiers.md` keeps the upstream complexity guidance as advice, not as a
runtime guarantee.

## Guardrails instead of upstream shell hooks

- Upstream wired Bash hook scripts through `.claude/settings.json`. DSH Game Studio does not ship
  or activate those scripts. Native TypeScript studio guardrails replace them and are active in
  initialized workspaces. Their exact behavior, events and limits are documented in the project
  README.
- The native equivalents cover the read guard; commit validation; protected-branch and release
  advisories; write, registry, asset and skill-change advisories; destructive-shell and secret-path
  protection; git activity, compaction and checkpoint archiving; and bounded session orientation.
  An opt-in guard decision audit (`features.guard_audit` or `DSH_GAME_STUDIO_GUARD_AUDIT`) can
  append JSON Lines allow/deny/warn records with stable codes and shell-command digests to
  `production/session-logs/guard-audit.jsonl`; it is off by default and logging never changes a
  guard decision.
  Windows-only toast notifications and the upstream statusline JSON protocol are not reproduced:
  DSH owns notifications and status display. Tool advisories are appended to the model-visible
  result after a successful call because DSH's pre-execute allow decision cannot carry a warning.
  The upstream `validate-agent-artifact.sh` SubagentStop warning has no DSH event equivalent;
  verify any artifact path named in a subagent prompt after the subagent returns.
- The runtime pack calls these protections **studio guardrails**. It does not promise that a
  particular upstream hook name, event, JSON schema or exit code exists in DSH. The upstream hook
  documents are retained as historical reference with a banner saying so.
- `.dsh/hooks/yaml-helper.sh` does not exist. Configuration is resolved by the Node CLI:
  `node .dsh/scripts/game-studio.mjs config resolve --keys <comma-list>`. On success it exits 0
  and prints `key: value (source)` lines; usage errors such as an unknown requested key exit 2.
  The upstream-derived shell helpers remain under `.dsh/scripts/` for deterministic file work;
  they are not hooks and are invoked explicitly with `bash`.

## Instructions live in AGENTS.md, not CLAUDE.md

- DSH project instructions use `AGENTS.md`. References to `CLAUDE.md` in generated content point
  to `AGENTS.md`.
- DSH does not expand `@path` imports. The three imports referenced by the upstream root
  instructions (directory structure, coordination rules and coding standards) are merged into
  `.dsh/docs/studio-rules.md`, together with the rest of the always-on studio rules. Read that
  file when you need the full studio rules, or copy the parts you want into your project's
  `AGENTS.md`.
- `/setup-engine` updates the Technology Stack and the `ENGINE-REFERENCE-IMPORT` marker in a root
  `AGENTS.md` when one exists. It writes a plain "Engine reference: docs/engine-reference/<engine>/VERSION.md (read on demand)"
  line, never an `@` import. When no root `AGENTS.md` exists, it reports that fact and relies on
  `project.yaml`; it does not invent an instruction file.
- The upstream `CLAUDE.local.md` template is shipped as `local-instructions-template.md` for
  personal notes. Keep personal preferences in your own DSH user or project settings; a local
  notes file is not auto-loaded by this pack.

## Configuration CLI instead of the Bash/Python helper

- `project.yaml` remains the project configuration store, with `project.local.yaml` for personal
  overrides and the legacy text mirrors where upstream documented them.
- Skills resolve settings with the Node CLI, not by sourcing a shell library:
  `node .dsh/scripts/game-studio.mjs config resolve --keys a,b`. Related subcommands are
  `config get <path>`, `config validate`, `config explain <path>`, `config resolve-code-root`,
  `config resolve-test-root` and `config rigor`. JSON output is available with `--json` on each
  command; see the project README for the complete command contract and exit codes.
- `/project-settings` uses the CLI for reads and the copied `.dsh/scripts/config-set.sh` for
  validated writes. `log_decision` and `is_always_ask_category` are conventions described in
  `automation-modes.md`, not shell functions: append the decision-log entry with the normal file
  editing tools and check the resolved `modes.automation_always_ask` list.
- Upstream's Python-dependent parsing notes are historical. The runtime CLI is Node-based.

## Tools and shell

- Tool names follow DSH: `read`, `write`, `edit`, `grep`, `glob`, `bash`, `web_search`,
  `web_fetch`, `ask_user_question`, `todo_write`, `subagent` and the skill tool.
- Generated instructions name the shell tool `bash` and show POSIX shell syntax. On Windows the
  DSH shell tool is `pwsh`: use PowerShell equivalents for redirection, environment variables,
  quoting and path syntax when running commands there. The copied shell helper scripts still
  expect a POSIX bash (Git Bash on Windows); when bash is unavailable, run the Node CLI
  equivalents instead.
- The upstream Claude Code sandbox, permission modes, `/clear`, `/model`, `/effort` and
  `CLAUDE_CODE_*` environment switches are not part of the DSH contract. Start a fresh session
  when a skill asks for one; choose the model with the DSH client, not inside a skill.

## Content and provenance

- All generated text is English, UTF-8 and LF. No generated file carries a per-file "generated"
  banner; provenance and hashes live in `.dsh/runtime-manifest.json` and `upstream.lock.json`.
- Upstream-only internals are retained as reference only where useful, each marked by a banner
  under its title pointing to this page. The active runtime contract is this page,
  `dsh-runtime.md`, `config-resolution.md` and the project README.
- The upstream QA harness is adapted into `.dsh/qa/` (catalog, rubric, 124 behavioral specs and
  templates). `/skill-test` and `/skill-improve` drive it through the native
  `node .dsh/scripts/game-studio.mjs qa ...` CLI. Static and audit modes are deterministic;
  spec and category modes are structured semantic reviews of written instructions, not execution.
