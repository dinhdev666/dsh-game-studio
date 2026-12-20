# DSH Game Studio QA Harness

This directory is the packaged, DSH-native quality layer for the studio skills and role cards. It
adapts the upstream `studio-tests/` harness without carrying its runtime assumptions. See
`ATTRIBUTION.md` for upstream provenance and license.

## Assets

| Path | Purpose |
|---|---|
| `catalog.json` | Canonical 75 skills, 49 role cards, categories, priorities and spec paths; three intentional aliases are listed separately |
| `quality-rubric.md` | Category metrics for skills and role-card prompts |
| `specs/skills/<category>/<name>.md` | Behavioral spec for each canonical skill |
| `specs/agents/<tier>/<name>.md` | Behavioral spec for each role card |
| `templates/` | Templates for new DSH-native specs |

These packaged assets are immutable seeds. Run history and saved reports live in the initialized
project at `.dsh/qa-state/` so `init --refresh` can update the seed without erasing results.

## CLI

Run the installed CLI or the project-local launcher:

```sh
node .dsh/scripts/game-studio.mjs qa static [name|all|agent <name>] [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa audit [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa context <name> --mode spec|category [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa record <static|spec|category> <name> --verdict V [--date YYYY-MM-DD] [--report FILE|-] [--allow-missing] [--json]
node .dsh/scripts/game-studio.mjs qa compare --baseline FILE [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa validate [--scope workspace|package] [--json]
```

The harness is pure Node/TypeScript: no shell, Python, awk or platform-specific helper is required.

### Scope

- **workspace** (default after initialization): reads `.dsh/skills`, `.dsh/agents` and `.dsh/qa`; writes
  history only under `.dsh/qa-state` after an explicit `qa record`.
- **package** (default before initialization or with `--scope package`): reads the installed
  `studio/` tree and is read-only. Use it to audit the canonical catalog.

### Modes

- **`static`** is deterministic. It checks DSH frontmatter, phase structure, outcome vocabulary,
  ask-before-write language, handoff, runtime fit and auxiliary files. A role-card static review is
  observational and unscored. It never writes.
- **`spec`** and **`category`** are semantic reviews performed by the model using `qa context`. The
  CLI resolves the target, spec or rubric section, project guidance and verdict vocabulary; it does
  not pretend a substring check can judge behavior. Neither mode executes the skill.
- **`audit`** is a read-only coverage report over live skills, role cards, catalog entries and saved
  history. Intentional aliases are exempt; custom uncatalogued skills are reported as gaps.
- **`record`** validates the verdict, writes a report when supplied, and updates
  `.dsh/qa-state/records.json`. It refuses package scope, refuses to overwrite corrupt or
  unsupported history, rejects backdated results for the same dimension, takes an exclusive
  history lock so concurrent records are serialized, and commits report plus history together
  or cleans up both. Dates default to the local calendar day. The target must exist in the
  workspace unless `--allow-missing` is explicit. Report input is capped at 1 MiB.
- **`compare`** is a read-only baseline check. It compares current workspace history with an
  explicit history snapshot (`--baseline FILE`) and reports improved, unchanged, regressed, new
  and missing entries. Exit code is 0 when nothing regressed, 1 when a verdict regressed or
  baseline coverage is missing (or the baseline/current history is corrupt), and 2 for usage
  errors. `--json` emits the same deterministic report for CI.
- **`validate`** checks packaged asset integrity, counts, references, attribution and stale tokens.

## DSH evaluation rules

- Skills live at `.dsh/skills/<name>/SKILL.md` with `references/` read as part of the same skill.
  Frontmatter is validated on `SKILL.md` only.
- Role cards live flat at `.dsh/agents/<name>.md` and are prompts for `subagent`, `subagent_fork` or
  workflow `agent()`. They have only `name` and `description`; the caller chooses model and tools.
- `ask_user_question` is available in the main session, not inside subagents. A role card returns
  questions to its caller.
- Static mode exits 1 for an explicit unknown target, redirects an explicit alias to its
  canonical skill when present (or reports the alias exempt), and still exits 0 for `all` reports.
  Static review works without a workspace catalog.
- Reference files must be regular UTF-8 Markdown files: symlinks are not followed, binary or
  oversized files are skipped with explicit evidence, and an unreadable reference makes the
  static auxiliary check fail. Context reports carry `complete: false` and `issues` whenever
  evidence was unreadable, unsafe, oversized or truncated; project guidance over 128 KiB is
  visibly truncated. Context is bounded to 1 MiB overall.
- QA asset, skill, agent and spec paths are checked with canonical realpath containment, so a
  symlink cannot pull files from outside the selected scope into context.
- Project guidance is `AGENTS.md` when present. DSH does not expand `@path` imports; shared rules
  are read from `.dsh/docs/studio-rules.md`.
- A spec or category pass means the written instructions cover the assertions. It does not prove
  runtime behavior. Test real behavior in a throwaway project.

## Result vocabulary

- Static: `COMPLIANT`, `WARNINGS`, `NON-COMPLIANT`, `NOT ASSESSED`.
- Spec: `PASS`, `PARTIAL`, `FAIL`, `NOT ASSESSED`; worst-result order is FAIL, PARTIAL, NOT ASSESSED, PASS.
- Category: `PASS`, `WARNINGS`, `FAIL`, `NOT ASSESSED`; worst-result order is FAIL, WARNINGS, NOT ASSESSED, PASS.
