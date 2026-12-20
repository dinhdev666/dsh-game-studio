# Studio Guardrails and the Upstream Hook Reference

> **Upstream reference only.** Upstream Claude Code Game Studios wired Bash hook scripts through a
> upstream-runtime settings file. DSH Game Studio replaces them with native TypeScript studio guardrails.
> This page summarizes the upstream design so the guardrail mapping is intelligible; it does not
> claim that any upstream hook name, event, JSON payload or exit code is active in DSH. The exact
> behavior of the native guardrails is documented in the project README. See
> [DSH differences](dsh-differences.md).

## What DSH ships

DSH Game Studio ships **studio guardrails**, implemented as native TypeScript checks that are
active in initialized workspaces. They are not shell scripts and are not configured through a
`settings.json` file in this pack. The runtime pack's `.dsh/scripts/` directory contains deterministic file helpers that a
skill invokes explicitly; none of them is an event hook.

The active native guardrails are listed below; the project README is the authority for their
exact events, matching rules and limits:

- **Path-rule advisories** — after a successful `write`, `edit`, `apply_patch` or mutating
  `str_replace_editor` call, matching `.dsh/rules/*.md` text is appended to the model-visible
  tool result;
- **Read guard** — refuses an unbounded `read` of a document over `features.read_guard_kb`
  (default 40 KB) under `design/`, `docs/architecture/` or `production/session-state/` and returns
  its heading index; ranged reads pass;
- **Shell and path safety** — refuses `git commit --no-verify` / `-n`, force pushes, destructive
  `git reset --hard` / forced `git clean`, recursive forced deletion, `sudo`/`doas` privilege
  escalation (including wrappers and quoted command substitutions), world-writable `chmod 777`,
  secret `.env*` access and text edits of `.uasset`/`.umap` files;
- **Sensitive paths** — denies reading, viewing, searching or modifying `.env*` files, including
  case variants and symlink aliases; `.env.example` and `.env.sample` remain allowed;
- **Generated-runtime protection** — refuses file-tool mutation of `.dsh/runtime/**`,
  `.dsh/scripts/game-studio.mjs` and `.dsh/game-studio.json`;
- **Commit validation** — blocks commits with invalid staged data JSON; appends design-section,
  hardcoded-value, TODO-owner and unresolved-code-root warnings after commit commands;
- **Write guard** — warns about protected overwrites, invalid or locked config values, prototype
  boundaries and headers, active localization freezes and subagent write exceptions;
- **Registry guard** — warns when entity or TR-ID registry entries are removed, renumbered out of
  existence, given unsupported statuses, or laid out unreadably;
- **Asset validation** — reports invalid data JSON and Godot asset naming warnings after writes;
- **Skill-change advisories** — reminds the model to run `/skill-test static <name>` after edits;
- **Shell advisories** — reminds about pushes to `main`, `master` or `release/*` and about tag,
  merge, release and deployment actions;
- **Workspace context** — adds the short initialized-workspace guide plus bounded orientation:
  git branch and recent commits, resolved review mode, config notes, stage disagreement, active
  sprint and milestone, engine-reference checks, gap observations, session checkpoint preview
  and an optional cached plugin update notice;
- **Lifecycle audit** — best-effort agent start/dispose records in
  `production/session-logs/agent-audit.log`;
- **Guard decision audit** — opt-in JSON Lines records for guarded read, mutation, shell and
  search calls in `production/session-logs/guard-audit.jsonl`; set `features.guard_audit` or
  `DSH_GAME_STUDIO_GUARD_AUDIT`. Records contain stable decision codes and a command digest, not
  raw shell text; the file rotates once at 256 KiB and auditing never changes a decision;
- **Session checkpoint archive** — logs compaction markers and archives changed checkpoint and
  git activity at root-agent turn end without deleting `active.md`. `features.session_state: off`
  disables this pipeline.

DSH pre-execute allows or refuses; it cannot carry a warning with an allow decision. Advisory
checks therefore run after the mutation or command and append their findings to the
model-visible result. They never roll back or claim the action was blocked. The upstream
Windows-only toast notification and statusline JSON protocol have no native counterpart: DSH
owns notifications and its status display.

## Upstream hooks and what they did

The upstream pack shipped eighteen Bash scripts under its hooks folder plus a `statusline.sh`:
fifteen wired event hooks, two sourced helpers (`yaml-helper.sh` and `update-check.sh`) and one
unwired diagnostic (`log-instructions.sh`). They covered commit and push validation, write and
read checks, asset validation, agent audit logging, session start/stop and context-compaction
bookkeeping. The upstream pages under
`hooks-reference/` retain their detailed descriptions as historical reference, each with this
banner.

Two upstream design lessons are preserved in the generated skills and rules:

1. **Observations, not verdicts.** A helper reports what it found and why a check did not run;
   the calling skill applies the project's modes and overrides.
2. **A skipped check announces itself.** Missing input or an unresolved code root must appear in
   the output as `NOT ASSESSED` or an equivalent, never as a silent pass.

## Migration mapping

| Upstream mechanism | DSH Game Studio |
|---|---|
| Upstream `settings.json` hook wiring | Native TypeScript studio guardrails listed above; see README |
| Bash `validate-*` hooks | Native read, commit, write, registry, asset and advisory equivalents listed above. Advisories run after dispatch; commit JSON validation blocks before dispatch |
| Bash `session-start.sh` / `session-stop.sh` / `pre-compact.sh` | Bounded orientation in workspace context, compaction marker on `source: compact`, and root turn-end checkpoint/git archive gated by `features.session_state` |
| Upstream Bash config helper | `node .dsh/scripts/game-studio.mjs config resolve --keys ...` |
| `statusline.sh` | No studio statusline is shipped; use the DSH client's own status display |
| Upstream `update-check.sh` | Optional native cached notice for DSH Game Studio releases; disabled by `updates.check: false` or `CI`; never blocks on the network |
| Upstream `notify.sh` | Not reproduced: DSH owns notifications and exposes no matching toast hook |
| Upstream agent-memory hook enforcement | Path-scoped rule `.dsh/rules/agent-memory.md` and the subagent write advisory |

## Historical detail

The upstream event schemas and sample scripts are kept under `hooks-reference/` for readers who
need to understand the original design. They are not installation instructions. Their prose,
paths and sample code retain upstream names and the upstream `.claude/` layout verbatim; the
active DSH pack neither ships `.dsh/hooks/` nor defines the upstream shell functions.
