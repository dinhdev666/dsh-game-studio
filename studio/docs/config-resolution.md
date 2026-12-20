# Config Resolution

How a skill learns its effective settings in DSH Game Studio.

## The command

Skills resolve configuration with the Node CLI, from the project root:

```bash
node .dsh/scripts/game-studio.mjs config resolve --keys a,b
```

The command:

- exits 0 on a successful resolution, and exits 2 for usage errors such as an unknown requested key;
- prints one `key: value (source)` line per requested key;
- accepts a comma-separated `--keys` list and may be called again for other keys;
- resolves the same precedence chain the upstream helper documented.

Related commands: `config get <path>` prints one resolved value; `config validate` reports
unknown keys, wrong shapes, invalid enum values and out-of-range values without changing
resolution; `config explain <path>` lists the local, base, legacy, rigor and default candidates
and marks the winning source; `config resolve-code-root` and `config resolve-test-root` print the
resolved engine roots or the validation reason; `config rigor` prints the rigor level. Add
`--json` to any of these commands for a structured result. Derived `--keys` labels include
`gate_level`, `engine_values`, `specialists`, `review_gate`, `perf_budgets`, `input_methods` and
`engine_row`. See the project README for the complete CLI contract.

## Skills run it themselves

DSH does not pre-execute `!`command`` lines in a skill body. A generated skill shows the command
in a fenced `bash` block and tells the model to run it before continuing. The model uses the
printed values as-is and does not re-derive them. If the command fails or prints no value for a
key, the skill falls back to the defaults below and says the settings could not be read.

## Precedence

| Step | Source | Applies to |
|---|---|---|
| 1 | `project.local.yaml` | settings on the local-override whitelist |
| 2 | `project.yaml` | all keys |
| 3 | legacy plain-text mirrors | `modes.review_mode` and `project.stage` |
| 4 | `modes.rigor` expansion | the six knobs rigor fronts |
| 5 | documented default | the table below |

An explicit value wins over the rigor expansion; the expansion wins over a terminal default. That
ordering keeps an existing `docs.density` or `modes.workflow` setting working exactly as written.

The six knobs `modes.workflow`, `docs.density`, `qa.level`, `modes.story_granularity`,
`modes.review_mode` and `team.size` have no terminal default. They derive from `modes.rigor` when
unset. `modes.review_mode` and `team.size` may also be overridden in `project.local.yaml`.

| `modes.rigor` | workflow | docs.density | qa.level | story_granularity | review_mode | team.size |
|---|---|---|---|---|---|---|
| `minimal` (default) | minimal | terse | minimal | coarse | solo | individual |
| `standard` | standard | balanced | standard | balanced | lean | individual |
| `full` | full | thorough | full | fine | full | studio |

## Defaults

| Key | Default |
|---|---|
| `modes.automation` | `collaborative` |
| `modes.rigor` | `minimal` |
| `modes.automation_always_ask` | `scope_changes`, `file_deletions`, `schema_changes` |

`testing.strict` has no single default: its unset behavior is per skill. `smoke-check` treats
unset as blocking; authoring skills use the story-type table in `coding-standards.md`.

## Failure behavior

The CLI is designed to emit a complete block even when configuration is malformed. Typical
degradations:

| Condition | Behavior |
|---|---|
| `project.yaml` absent | defaults; local overrides are ignored and a note says the base file is absent |
| Empty or truncated file | defaults; a note distinguishes empty from absent |
| Malformed YAML | unreadable keys resolve empty and fall through |
| Invalid enum value | chain continues; the rejected value is named in `notes:` |
| Missing local file | local step skipped, no error |
| Locked key in `project.local.yaml` | ignored and named on `notes:` |

A wrong-shaped value (a list where a scalar belongs) resolves empty without a note. Run
`config validate` to report unknown keys, wrong shapes, invalid enums and out-of-range values with
file and line, or `config explain <path>` to see which candidate won and which were ignored. The
validator recognizes `features.guard_audit` and its `on|off|true|false|yes|no|1|0` values.
`/project-settings` shows the value that is actually in effect.

## Why not inject at session start

Per-skill reads are fresher as `/project-settings` writes land, and only load where they are
needed. Session start does not inject configuration in this pack.
