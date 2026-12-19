---
name: project-settings
description: "Shows or changes a project setting and where its value comes from. Use to check or set one."
user-invocable: true
---

# /project-settings — view or change project config

Manages `project.yaml` (team-wide, committed) and `project.local.yaml` (per-developer overrides,
gitignored). Arguments are the text supplied with the command.

**Automation mode**: run `node .dsh/scripts/game-studio.mjs config resolve --keys automation` first
and follow `.dsh/docs/automation-modes.md`. Writing `project.yaml` is a `schema_changes` decision,
so this skill confirms config writes even in `autonomous` mode unless the user removed
`schema_changes` from the always-ask list.

## Phase 0: Parse arguments

| Form | Mode |
|---|---|
| `/project-settings` (no args) | View-all (Phase 2) |
| `/project-settings <key>` | View-one (Phase 3) |
| `/project-settings <key>=<value>` | Set-yaml (Phase 4) |
| `/project-settings --local <key>=<value>` | Set-local (Phase 5) |

For the write forms, split on the first `=` after removing a leading `--local`. If the key or value
is empty, or the form matches none of the four, go to Phase 6.

## Phase 1: Runtime commands

Run commands from the project root with the `bash` tool (use `pwsh` equivalents on Windows). DSH
does not pre-execute them for you.

- **Read all settings:** `node .dsh/scripts/game-studio.mjs config resolve`
- **Read named settings:** `node .dsh/scripts/game-studio.mjs config resolve --keys <comma-list>`
- **Read one raw value:** `node .dsh/scripts/game-studio.mjs config get <path>`
- **Validated write:** `bash .dsh/scripts/config-set.sh [--local] <key> <value> [--dry-run]`

The CLI prints `key: value (source)` lines. The write helper prints TSV rows: `file`, `enum`,
`whitelist`, `reserved`, `known`, `shadow`, `current`, `edit`, `readback`. It validates enums,
the local whitelist, known keys and YAML layout, keeps comments and line endings, and writes only
when called without `--dry-run`. If `.dsh/scripts/game-studio.mjs` is missing, the workspace is
not initialized: report that and stop. If `project.yaml` is absent, say so and suggest `/start`.

## Phase 2: View-all

1. Run `node .dsh/scripts/game-studio.mjs config resolve` and show the printed settings and notes.
   Do not re-derive values or hide `notes:`.
2. If `notes:` reports schema problems, say which file and value each note names.
3. Explain the annotations: `(project.local.yaml)` is a local override, `(rigor:<level>)` is derived
   from rigor, `(default)` is a fallback, and values derived from `modes.rigor` can still be set
   explicitly in `project.yaml`. A `reserved` key is stored but nothing reads it, so setting it
   changes no behavior today.

## Phase 3: View-one

1. Run `node .dsh/scripts/game-studio.mjs config resolve --keys <key>` and show the matching line.
2. Run `node .dsh/scripts/game-studio.mjs config get <key>` to show the effective value plainly.
3. If the key is absent from both outputs, say it is not a known studio setting; do not invent a
   value or a source. Known keys and their meaning are documented in `.dsh/docs/effects-map.md`.
4. For a key derived from rigor, say that an explicit value wins over the derived value:
   `/project-settings <key>=<value>`.

## Phase 4: Set-yaml

1. **Dry run:** run `bash .dsh/scripts/config-set.sh <key> <value> --dry-run` and read every row.
   - `enum` `invalid`: show the allowed values and stop; nothing was written.
   - `known` `no`: nothing in the studio reads that key; it is usually a typo. Show the nearest key
     when the row names one and ask whether to use it, write anyway, or cancel. Continue only on
     an explicit choice.
   - `reserved` `yes`: warn before asking: "Note: `<key>` is reserved; no skill or guardrail reads
     it, so setting it changes no behavior. The value is stored either way."
   - `shadow` `yes`: warn that `project.local.yaml` currently overrides this key, so writing
     `project.yaml` will not change the effective value.
2. **Approval:** ask with `ask_user_question`: set `<key>=<value>` in `project.yaml`? Options:
   yes, write / no, cancel. A skipped or dismissed answer cancels.
3. **Write:** run the same command without `--dry-run`, show its `edit` and `readback` rows, and
   confirm the written value. If it exits 3, 4, 5 or 6, the value was refused and nothing was
   written; explain the row that refused it.
4. **Engine name:** when `<key>` is `engine.name` and a root `AGENTS.md` exists, update its
   `ENGINE-REFERENCE-IMPORT` marker to the plain line
   `Engine reference: docs/engine-reference/<engine>/VERSION.md (read on demand)`. DSH does not
   expand `@` imports, so never write an `@docs/...` line. If no `AGENTS.md` exists, say the
   reference line was not added; the rest of the engine setup belongs to `/setup-engine`.
5. **Rigor:** when `<key>` is `modes.rigor`, re-run `config resolve` for `workflow,docs.density,
   qa.level,story_granularity,review_mode,team.size` and show the new values with their sources.

## Phase 5: Set-local

1. Run `bash .dsh/scripts/config-set.sh --local <key> <value> --dry-run`.
   - `whitelist` `locked`: say the key is project-wide and suggest the non-local form; stop.
   - `enum` `invalid`: show allowed values; stop.
   - `known` `no` and `reserved` `yes`: ask/warn as in Phase 4. Local overrides require an existing
     `project.yaml`; the script reports it when absent.
2. **Approval:** ask with `ask_user_question`: set `<key>=<value>` in `project.local.yaml` (your
   personal, gitignored override)? Options: yes, write / no, cancel.
3. **Write:** run without `--dry-run` and show the `edit` and `readback` rows.

## Phase 6: Usage

```text
Usage:
  /project-settings                          — view all effective config
  /project-settings <key>                    — view one setting
  /project-settings <key>=<value>            — change a setting (project.yaml)
  /project-settings --local <key>=<value>    — change a setting locally
Examples:
  /project-settings modes.review_mode
  /project-settings modes.review_mode=full
  /project-settings --local modes.automation=autonomous
```

## Notes

- The runtime CLI (`.dsh/scripts/game-studio.mjs`) resolves values and prints provenance. The write
  helper (`.dsh/scripts/config-set.sh`) is the copied upstream shell helper with its enum and
  whitelist tables embedded; it expects bash.
- Derived values are not stored. `modes.workflow`, `docs.density`, `qa.level`,
  `modes.story_granularity`, `modes.review_mode` and `team.size` derive from `modes.rigor` when no
  file sets them. Show the CLI's source annotation rather than calling them unset.
- For which value to choose, see `settings-guidance.md`; for what each setting does, see
  `effects-map.md`.
