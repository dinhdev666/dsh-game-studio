# DSH Game Studio

DSH Game Studio is an AI-assisted game development studio for DeepSeek
Harness. It combines adaptable studio workflows, specialist roles, path-scoped
standards, project-aware guardrails and native DSH integration, with a
foundation for independent, DSH-first features.

The studio catalog adapts
[Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios)
v1.3.0, [awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)
3.1 (main) and [opengame](https://github.com/nexu-io/opengame) game-production
and runtime materials. DSH Game Studio is an independent project and is not limited to upstream parity: native capabilities and original features can evolve on their own release cycle.

The documentation and studio runtime are in English. Plugin Manager metadata
is localized for every language DSH ships with, plus Vietnamese. This is a
native, TypeScript-authored DSH bundle with no global installation step and no
machine-wide copy of studio files.

## What you get

| Area | Included |
|---|---|
| Skills | 163 studio skills: 78 Claude Code Game Studios workflows plus 82 awesome-gamedev-agent-skills skills, the `router`, and `opengame-game` and `opengame-publish` |
| Role cards | 49 specialist prompts for design, art, audio, narrative, engineering, QA, production, release and live operations |
| Rules | 14 path-scoped rule documents with a generated index |
| Studio docs | Templates, director gates, engine and genre references, workflow guides, and 60 project-facing reference documents |
| Studio QA | Adapted catalog, quality rubric, 124 behavioral specs and templates, driven by `/skill-test` and `/skill-improve` through the native `qa` CLI |
| Reference libraries | awesome-gamedev-agent-skills router, Game Loop, Web Game Playtest, Game Visuals, Game Feel, Create Game Assets, Save Systems, engine/discipline/genre/workflow skills, 412 trigger prompts, runtime helpers; opengame browser-game craft handbooks, publishing guides, offline Three.js runtime helpers and arcade-2d kits |
| Runtime | Native DSH skill provider, project-local initializer with a read-only integrity `doctor`, Node configuration resolver with validation, explanation and JSON output, `qa` CLI with baseline comparison and trigger-eval coverage, native game verification and provenance commands, and project-scoped guardrails with an opt-in guard decision audit |
| Presentation | Localized plugin metadata for German, English, Spanish, French, Japanese, Portuguese, Russian, Vietnamese and Simplified Chinese, plus an original 36×36 controller icon in the DSH blue gradient family |

## Requirements

- DeepSeek Harness `0.4.0-alpha.1` or a compatible `0.4.x` release (declared as
  `^0.4.0-alpha.1`).
- Node.js 22 or newer for the plugin runtime and CLI.
- pnpm for developing this repository. Do not use npm here.
- Some upstream-derived studio helpers are POSIX shell scripts. Those helpers
  need `bash` and standard Unix tools, and run with DSH's `bash` tool on macOS
  and Linux. On Windows, use Git Bash or WSL for those helpers. The plugin's
  own skill provider, workspace initializer, CLI, configuration resolver, QA
  harness and guardrails are cross-platform Node code.
- Optional reference helpers use Python 3.10+ (engine checkers and image tools), or
  a project-local Playwright installation for `web-game-playtest`; the Game Loop
  journal helper is a zero-dependency Node port. Missing optional tools are
  reported by each helper and do not break the plugin runtime.

## Install

DSH can install this plugin directly from the GitHub repository. The compiled
runtime under `dist/` is committed, so a Git install does not run build scripts
or ask pnpm to approve dependency scripts.

For a local development checkout, build it first with pnpm:

```sh
pnpm install
pnpm run build
```

Then open DSH, go to **Plugins** → **Add plugin**, choose the local directory
that contains this package, and install it. The row appears as **DSH Game
Studio**. Installing only registers the bundle; it does not write into your
home directory or initialize a project.

Start a new DSH session to pick up the plugin after installation. The bundle
declares one Host row, `dsh-game-studio`, in `cordis.patch.yml`. It requires
the Host `skills` service and registers a provider on `ctx.skills`.

## First run

Open the folder where you want the game project to live. In a new DSH session:

```text
/start
```

Before a workspace is initialized, the packaged `/start` skill tells the model
to run the bundled initializer:

```sh
node "<installed-package>/dist/cli.js" init --target .
```

The initializer is idempotent. It is safe to run again and never overwrites
existing project files or existing studio files unless you explicitly pass
`--refresh`.

Initialization writes:

| Path | Contents |
|---|---|
| `.dsh/skills/` | Packaged studio skills and their references |
| `.dsh/agents/` | Specialist role cards and the DSH delegation guide |
| `.dsh/rules/` | Path-scoped rules and `INDEX.md` |
| `.dsh/docs/` | Studio guides, DSH runtime notes and templates |
| `.dsh/qa/` | Adapted QA catalog, rubric, behavioral specs, templates and attribution |
| `.dsh/scripts/` | Upstream shell helpers plus `game-studio.mjs` |
| `.dsh/runtime/` | Compiled TypeScript runtime used by `game-studio.mjs` |
| `.dsh/engines/`, `.dsh/genres/` | Engine and genre reference material |
| `.dsh/runtime-manifest.json` | Generated asset inventory, source paths and hashes |
| `.dsh/game-studio.json` | Marker identifying an initialized studio workspace |
| `project.yaml` | Studio configuration template, written only when the project has none |
| `.gitignore`, `.gitattributes` | Adapted repository hygiene templates, written only when absent |
| `docs/engine-reference/`, `docs/architecture/`, `docs/registry/` | Baseline engine references, TR/architecture registries and workflow guides, written only when absent |
| `docs/WORKFLOW-GUIDE.md`, `docs/COLLABORATIVE-DESIGN-PRINCIPLE.md` and related guides | Project-facing workflow references adapted to DSH |
| `design/AGENTS.md`, `design/registry/entities.yaml`, `src/AGENTS.md` | Optional directory guidance and the baseline entity registry, written only when absent |
| `production/.gdignore`, `production/session-state/.gitkeep`, `src/.gitkeep` | Upstream scaffold placeholders: keep project records out of Godot imports and keep the state folders present |

Initialization deliberately does **not** create or overwrite a root `AGENTS.md`.
If your game project already has one, `/setup-engine` updates its engine
reference line when needed. Otherwise, the engine pin still lives in
`project.yaml`, and the always-on studio guidance is available at
`.dsh/docs/studio-rules.md`; add or import the parts you want in your own
`AGENTS.md`.

The marker in `.dsh/game-studio.json` scopes guardrails to that project. Other
folders opened in the same DSH profile are unaffected.

To inspect what would happen without writing:

```sh
node dist/cli.js init --target /path/to/game --dry-run
node dist/cli.js init --target /path/to/game --refresh --dry-run --json
```

`init --json` returns the full initialization result. Its `plan` object lists
`added`, `updated`, `removed` and `preserved` workspace paths, and its
`migration` object reports the workspace schema transition (`from`, `to`,
`required`, `compatible` and human-readable `actions`). A dry run reports the
same plan and migration details it would apply without writing anything.

To refresh managed files from an updated installation:

```sh
node dist/cli.js init --target /path/to/game --refresh
```

`--refresh` overwrites the managed files under `.dsh` and the launcher with the
installed version, and prunes managed runtime files recorded by an earlier
initialization that the new package no longer ships. It still does not
overwrite `project.yaml` or any
project-facing file installed at the root (`docs/**`, `design/**`, `src/**`,
`.gitignore`, `.gitattributes`, `production/.gdignore`,
`production/session-state/.gitkeep`). Back up local changes to `.dsh` studio files
before refreshing. Personal QA history under `.dsh/qa-state/` is not part of the
installed runtime and survives a refresh.

Add `--backup` to snapshot managed files and the marker before a refresh:

```sh
node dist/cli.js init --target /path/to/game --refresh --backup
node dist/cli.js init --target /path/to/game --refresh --backup ./studio-backup
```

`--backup` requires `--refresh`, copies the previous managed files and marker
into `.dsh-backup/<timestamp>/` by default (or the given directory), and
refuses to overwrite an existing backup path. Dry runs report the planned
backup path without creating it, and `init --json` includes `backup`.

To check an initialized workspace without writing anything:

```sh
node dist/cli.js doctor --target /path/to/game
node dist/cli.js verify --target /path/to/game --json
```

`doctor` and `verify` are aliases. They compare installed managed `.dsh` files
and the copied runtime against the packaged manifest and report missing,
modified and obsolete managed files, with suggested repair commands. The
report status is `healthy`, `warnings` (obsolete files only) or `failures`
(missing or modified files, unreadable or symlinked managed files, or a missing
packaged manifest). Human output lists the checked count and each issue; `--json`
returns `target`, `status`, `healthy`, `checked`, `missing`, `modified`,
`obsolete`, `errors`, `warnings` and `suggestions`. The command exits `1` only
for `failures`; `healthy` and `warnings` exit `0`. Project files and QA history
are never reported as obsolete managed files.

## Using the studio

After initialization, continue `/start` for onboarding. DSH lists the skills
as slash commands and through the `skill` tool. Common entry points:

| Command | Purpose |
|---|---|
| `/start` | Onboard and configure studio rigor, stage and automation |
| `/brainstorm` | Explore a game idea into a brief or concept |
| `/prototype` | Turn an idea into a playable browser prototype |
| `/setup-engine` | Pin an engine and generate its project configuration |
| `/create-architecture`, `/create-epics`, `/create-stories` | Plan technical design and delivery work |
| `/dev-story`, `/story-done` | Implement and close a story |
| `/team-combat`, `/team-level`, `/team-narrative`, `/team-audio`, `/team-ui` | Coordinate a specialist team around a feature |
| `/gate-check`, `/project-stage-detect`, `/next-step` | Check progress and choose the next studio action |
| `/skill-test static`, `/skill-test audit`, `/skill-improve` | Lint and audit the studio catalog, bundle semantic review context, and run the measured improvement loop |

All 163 packaged skills are available through the native provider before a
workspace is initialized. Initialization also copies them to `.dsh/skills`;
DSH project skills take precedence over the packaged runtime copies.

### Role cards in DSH

Role cards are not auto-loading DSH agent definitions. Read the relevant
`.dsh/agents/<role>.md` card and pass its instructions to `subagent`,
`subagent_fork`, or `workflow`'s `agent()` together with the task. The guide at
`.dsh/agents/README.md` describes the convention. DSH controls the tools and
model available to delegated work; a role card's tool list is guidance for the
prompt, not a per-agent sandbox.

### Configuration

`project.yaml` is the project configuration source. `project.local.yaml` holds
only locally overridable preferences. Resolution order:

1. `project.local.yaml`, for whitelisted preferences.
2. `project.yaml`, explicitly set values.
3. Legacy mirrors `production/review-mode.txt` and `production/stage.txt`.
4. The `modes.rigor` expansion (`minimal`, `standard`, or `full`).
5. Documented defaults.

Invalid enum values fall through instead of becoming effective settings.
Generated skills resolve their settings with the Node CLI:

```sh
node .dsh/scripts/game-studio.mjs config resolve --keys rigor,automation,workflow,qa.level
```

The command prints `key: value (source)` lines so derived and overridden values
are easy to diagnose. Upstream skills that used Claude Code's shell
preprocessing (`!` lines) now contain explicit English instructions to run
this command themselves.

Validate or explain the configuration without changing how it resolves:

```sh
node .dsh/scripts/game-studio.mjs config validate
node .dsh/scripts/game-studio.mjs config explain modes.rigor --json
```

`config validate [--root DIR] [--json]` checks `project.yaml` and
`project.local.yaml` and reports `unknown-key`, `wrong-shape`, `invalid-enum`
and `out-of-range` diagnostics with file, line, path and message. It returns a
report with `root`, `valid`, `diagnostics` and `notes`, exits `0` when valid and
`1` when any error diagnostic is present. It does not rewrite files or change
resolution; invalid values still fall through. The validator recognizes the
documented studio keys, including `features.read_guard`, `features.read_guard_kb`,
`features.session_state`, `features.guard_audit`, `updates.check` and
`testing.strict`, as well as the documented list and numeric shapes and ranges.
Same-indent YAML block lists are parsed as lists, and a scalar in a list field
is reported as `wrong-shape`. `engine.name` matching is case-insensitive across
validation, `config get`, and root resolution, so `godot` and `Godot` resolve
the same way.

`config explain PATH [--root DIR] [--json]` shows the full precedence chain for
one dotted setting. The result contains `path`, the winning `value` and
`source`, and `candidates` for `project.local.yaml`, `project.yaml`, the legacy
mirror, the `modes.rigor` expansion and the default. Each candidate reports
`present`, `valid`, `winner` and optional `value` or `detail`, so an ignored
orphan local override, locked local key or invalid enum is visible. An unknown
path falls through with an `unset` source; use `config validate` to catch typos.

`config schema [--json]` prints a JSON Schema document for `project.yaml`
derived from the same key, enum, list and numeric rules as `config validate`,
for editor validation and autocomplete.

Machine-readable output is available with `--json` on `config resolve`,
`config get`, `config validate`, `config explain`, `config rigor`,
`config schema`, `config resolve-code-root` and `config resolve-test-root`. `config resolve --json`
returns `root`, `keys`, `output` and `notes`; `config get --json` returns `path`,
`value` and `source`; `config rigor --json` returns `path`, `value` and `source`;
and each root-resolution command returns `status` (`ok`, `invalid` or `unset`)
with `root`, `source` or `reason` when applicable.

Derived lines are emitted only when named: `gate_level`, `engine_values`,
`specialists`, `review_gate`, `input_methods`, `perf_budgets` and `engine_row`.
Invalid enum values and duplicate YAML keys are reported in `notes:` while
resolution continues down the chain. An orphan `project.local.yaml` without a
`project.yaml` base is ignored and named in the notes.

Engine folders follow `.dsh/engines/engines.tsv` for Godot, Unity, Unreal and
Web. `engine.code_root` and `engine.test_root` may override them, including
`.` for a flat web project. An unusable override reports `invalid` with its
reason and never falls back to a guessed folder.

## Studio QA harness

The adapted upstream QA harness ships at `.dsh/qa/` and is immutable under normal
use; run history lives separately in `.dsh/qa-state/`. The native `qa` commands
work on the initialized workspace by default and accept `--scope package` for
the read-only packaged catalog:

```sh
node dist/cli.js qa static all --json
node dist/cli.js qa audit
node dist/cli.js qa context skill-test --mode category --json
node dist/cli.js qa validate
node dist/cli.js qa compare --baseline .dsh/qa-state/records.json --json
node dist/cli.js qa triggers --scope package --json
```

`static` and `audit` are deterministic Node checks. `context` bundles a target,
its adapted spec or rubric section, and project guidance for model evaluation;
`record` validates a verdict and optional report before writing history.
`record` normally requires the named skill or role card to exist in the live
workspace; pass `--allow-missing` to record an intentional removal. When a
report comes from a file or stdin (`--report FILE` or `--report -`), it is
limited by the QA harness input bound.

`compare --baseline FILE [--scope workspace|package] [--root DIR] [--json]`
compares the current workspace QA history with a saved baseline snapshot in the
same history format. It reports improved, unchanged, regressed, new and missing
entries per dimension, with the baseline and current history paths. It exits
`1` when any entry regressed or is missing from current history, and `0`
otherwise. Current history is read from `.dsh/qa-state/records.json`; package
scope has no mutable history, so use the workspace scope (the default in an
initialized workspace) for a meaningful comparison.

`qa baseline <FILE> [--root DIR] [--json]` validates the current workspace QA
history and writes an atomic comparison snapshot to `FILE` without modifying
workspace history. It refuses package scope, absent history, and corrupt or
unsupported history. Use the snapshot with `qa compare --baseline FILE`.

All `qa` commands accept `--scope workspace|package`, `--root DIR` and `--json`.
Workspace scope reads `.dsh/**` and writes history only after an approved
`record`; package scope reads the installed `studio/` tree and is read-only.
Behavioral specs cover 75 canonical skills and 49 role cards; the three
intentional redirect aliases (`help`, `settings`, `changelog`) are reported as
exempt. Spec and category review read written instructions and do not prove
runtime behavior. The full upstream MIT notice for the adapted harness is in
`.dsh/qa/ATTRIBUTION.md`.

`qa triggers` validates the 412 adapted awesome-gamedev-agent-skills trigger prompts
offline: unique ids, prompt/kind/expected shape, known target skills, and at least
three should-trigger prompts plus one near-miss per catalogued skill. It does not
call a model or record a verdict; use it to check coverage before scoring a judge.

## Reference libraries and game verification

The generated catalog combines three pinned reference projects. Claude Code Game
Studios supplies the studio process layer (skills, role cards, rules, templates,
project scaffold and QA harness). awesome-gamedev-agent-skills supplies engine,
discipline, genre and workflow skills plus the `router`, `game-loop`,
`web-game-playtest`, `game-visuals`, `game-feel`, `create-game-assets`,
`save-systems` and store-publishing guides. opengame supplies the host-neutral
browser-game production workflow, craft handbooks, multi-channel publishing
guidance, and offline Three.js and arcade-2d runtime kits.

All 163 skills are flattened into `.dsh/skills/<name>/` and served by the native
DSH provider. Their bundled references, scripts and assets stay beside each
skill. awesome and opengame Claude/Codex plugin manifests, site generators and
hosted OpenMotion/OpenDesign services are not shipped. Reference metadata,
trigger evals, provenance and license notices live under `.dsh/awesome/` and
`.dsh/opengame/`; runtime kits live under `.dsh/kits/opengame/`. The `router`
skill is named in workspace context so DSH sessions can route game-development
requests without a Claude SessionStart hook.

Game Loop's checkpoint/journal helper is ported to Node at
`.dsh/skills/game-loop/scripts/game_loop.mjs`; it keeps the `start`, `keep`,
`discard`, `status`, `export` and `finish` actions, pass budgets, snapshots,
fingerprints and web-report validation. `web-game-playtest` ships its Node
Playwright runner and browser-plan reference; install Playwright in the game
project when using it.

DSH-native verification replaces opengame's hosted game service:

```sh
node .dsh/scripts/game-studio.mjs game check prototypes/my-game --strict --json
node .dsh/scripts/game-studio.mjs game provenance prototypes/my-game --write --json
```

`game check` validates a browser-game directory offline (missing `index.html`,
external dependencies, missing local assets, direct ad-channel SDK calls,
unrewarded ad flows, lifecycle pairing, `window.__omGame.runSelfTests`, cover,
`game.json` and `tuning.json`). Remote imports are checked in inline scripts,
local script files and CSS. The report includes `scanComplete` and
`skippedFiles`; hitting the file or text budget emits a `SCAN001` error instead
of reporting a false OK. It returns `0` when no error remains, `1` on findings,
and `2` for usage errors. `game provenance` hashes regular files into
`provenance.json`; `--write` updates it atomically, and without `--write` it
verifies an existing manifest, including its schema, `sha256` algorithm, entry
types and duplicate-path rejection.

## Native DSH guardrails

The Host bundle registers TypeScript listeners on DSH events. Guardrails are
project-scoped: they only act when the relevant session belongs to a workspace
with `.dsh/game-studio.json`. They do not use Claude Code's hook protocol and
do not spawn a hook daemon. Blocking checks run on `tools/pre-execute`;
warn-only checks append their findings to the model-visible result on
`tools/post-execute`, because a DSH allow decision cannot carry a warning.

What is active today:

| Guardrail | DSH event | Behavior |
|---|---|---|
| Path-rule advisories | `tools/post-execute` | After a successful `write`, `edit`, `apply_patch`, or mutating `str_replace_editor` call, matches the changed project-relative paths against `.dsh/rules/*.md` `paths:` globs. Appends the full text of each matching rule to the model-visible tool result, preserving the original result. Rules are deduplicated per call. |
| Read guard | `tools/pre-execute` | Refuses an unbounded `read` (no `offset` and no `limit`) of a regular file strictly larger than `features.read_guard_kb` (default 40 KiB) under `design/`, `docs/architecture/`, or `production/session-state/`. Returns up to 40 headings with line numbers, skipping fenced code blocks. Ranged reads pass. `features.read_guard: off` or `false` (local first) disables it. Images, PDFs, and notebooks are exempt. |
| Shell and git safety | `tools/pre-execute` | Denies `git commit --no-verify` / `-n`, any force push (`--force`, `-f`, `--force-with-lease`, or a `+` refspec), `git reset --hard`, forced `git clean`, recursive forced `rm` or PowerShell `Remove-Item -Recurse`, `sudo` / `doas` privilege escalation, and world-writable `chmod 777`. Handles common chains, `cd`, `-C`, subshells, wrappers and quoted command substitutions; uncertain constructs remain allowed. Ordinary non-force pushes are not blocked, including to `main`. |
| Sensitive paths | `tools/pre-execute` | Denies reading, viewing, searching or modifying `.env*` files, including case variants and symlink aliases; `.env.example` and `.env.sample` remain allowed. Denies text-tool edits of `.uasset` / `.umap` binary assets. |
| Generated-runtime protection | `tools/pre-execute` | Denies file-tool mutation of `.dsh/runtime/**`, `.dsh/scripts/game-studio.mjs`, and `.dsh/game-studio.json`. The denial explains how to run `init --refresh` instead. |
| Commit validation | `tools/pre-execute`, `tools/post-execute` | Blocks `git commit` when staged data JSON under `assets/`, `Assets/`, or `Content/` is invalid. After a commit command, appends warnings for missing GDD sections at `standard` / `full`, possible hardcoded gameplay values, `TODO`/`FIXME`/`HACK` without an owner tag, or a code root that could not resolve. Handles staged or `-a`/path-limited working-tree copies. |
| Write guard | `tools/pre-execute`, `tools/post-execute` | Snapshots targets before mutation. After success warns about overwriting never-overwrite files, invalid enum values or locked keys in project YAML, review-mode pinning, missing prototype headers, prototype/code-root boundary crossings, string edits while localization freeze is ACTIVE, and subagent writes outside the new-artifact exception. |
| Registry guard | `tools/pre-execute`, `tools/post-execute` | Compares `design/registry/entities.yaml` and `docs/architecture/tr-registry.yaml` before and after a write. Warns about removed entries, statuses outside the allowed vocabulary, and unreadable layout. Never deletes or renumbers anything. |
| Asset validation | `tools/post-execute` | After a write under `assets/`, `Assets/`, or `Content/`, reports invalid data JSON as a corrective advisory and warns on Godot asset filenames containing uppercase letters, spaces or hyphens. |
| Skill-change advisories | `tools/post-execute` | After a write under `.dsh/skills/<name>/`, reminds the model to run `/skill-test static <name>`. |
| Shell advisories | `tools/post-execute` | After a shell call, reminds about pushes to `main`, `master`, or `release/*`, and about `git tag`, `git merge`, `gh release`, `butler push`, and `steamcmd +run_app_build` actions. |
| Workspace context | `systemPrompt.context` | Adds the workspace guide plus bounded orientation for initialized sessions only: git branch and last five commits, resolved review mode, config notes, stage disagreement, active sprint/milestone, engine-reference mismatches, fresh-project or documentation-gap observations, a capped CHECKPOINT preview with branch warning, and an optional plugin update notice. |
| Lifecycle audit | `agent/created`, `agent/disposed` | Best-effort appends timestamp, agent id and event to `production/session-logs/agent-audit.log` for initialized projects. Audit failures never fail a session or tool call. |
| Guard decision audit | `tools/pre-execute`, `tools/post-execute` | Opt-in: when `features.guard_audit` is enabled, appends JSON Lines records for guarded read, file-mutation, shell and search calls to `production/session-logs/guard-audit.jsonl`. Records carry a timestamp, tool, `allow`/`deny`/`warn` decision, stable code and fixed summary; shell commands are represented by a command digest and length, never raw text. The file rotates once at 256 KiB. Logging failures never change a decision. |
| Session checkpoint archive | `agent/created`, `agent/turn-stopping` | On compaction resume (`source: compact`) appends to `production/session-logs/compaction-log.txt`. At root-agent turn end archives changed `active.md` and recent git activity by content hash to `session-log.md` without deleting `active.md`. `features.session_state: off` disables it. |

Guard decision auditing is disabled by default. Enable it with
`features.guard_audit` in `project.yaml` using `on`, `off`, `true`, `false`,
`yes`, `no`, `1` or `0` (case-insensitive), or set
`DSH_GAME_STUDIO_GUARD_AUDIT` to a recognized value; the environment variable
wins when both are set. `config validate` recognizes the key and its values.
Audit records are project-local and stay under `production/session-logs/`,
which the shipped `.gitignore` excludes from Git.

Inspect the log without exposing raw commands:

```sh
node .dsh/scripts/game-studio.mjs audit summary --root /path/to/game
node .dsh/scripts/game-studio.mjs audit summary --root /path/to/game --limit 20 --json
```

`audit summary` is read-only, counts valid and malformed JSON Lines records by
decision and code, and lists recent entries with their command digests only.

Advisory findings never roll back an action and are never described as blocks.
The update notice reads a per-user cache (`~/.cache/dsh-game-studio/latest-release.json`
or `$XDG_CACHE_HOME`) and refreshes it at most once per day in the background;
it is off when `updates.check: false` or `CI` is set. Registrations are disposed
when the plugin unloads, optional Host services are resolved defensively, and
every listener ignores uninitialized directories.

These are deliberate native equivalents, not line-for-line copies of every
upstream Claude Code hook. See [Limitations](#limitations).

## CLI

The package installs a `dsh-game-studio` binary and ships the same runtime as
`.dsh/scripts/game-studio.mjs` inside initialized projects.

```text
dsh-game-studio init [--target DIR] [--dry-run] [--refresh] [--backup [DIR]] [--json]
dsh-game-studio status [--target DIR] [--json]
dsh-game-studio doctor|verify [--target DIR] [--json]
dsh-game-studio config resolve [--keys a,b] [--root DIR] [--json] [SYSTEM]
dsh-game-studio config get PATH [--root DIR] [--json]
dsh-game-studio config validate [--root DIR] [--json]
dsh-game-studio config explain PATH [--root DIR] [--json]
dsh-game-studio config resolve-code-root [--root DIR] [--json]
dsh-game-studio config resolve-test-root [--root DIR] [--json]
dsh-game-studio config rigor [--root DIR] [--json]
dsh-game-studio config schema [--json]
dsh-game-studio qa static [name|all|agent <name>] [--scope workspace|package] [--root DIR] [--json]
dsh-game-studio qa audit [--scope workspace|package] [--root DIR] [--json]
dsh-game-studio qa context <name> --mode spec|category [--scope workspace|package] [--root DIR] [--json]
dsh-game-studio qa record <static|spec|category> <name> --verdict V [--date YYYY-MM-DD] [--report FILE|-] [--root DIR] [--json] [--allow-missing]
dsh-game-studio qa compare --baseline FILE [--scope workspace|package] [--root DIR] [--json]
dsh-game-studio qa baseline <FILE> [--root DIR] [--json]
dsh-game-studio qa validate [--scope workspace|package] [--root DIR] [--json]
dsh-game-studio qa triggers [--scope workspace|package] [--root DIR] [--json]
dsh-game-studio game check [DIR] [--strict] [--json]
dsh-game-studio game provenance [DIR] [--write] [--json]
dsh-game-studio audit summary [--root DIR] [--limit N] [--json]
```

Examples:

```sh
node dist/cli.js init --target /path/to/game --json
node dist/cli.js status --target /path/to/game
node dist/cli.js doctor --target /path/to/game
node dist/cli.js verify --target /path/to/game --json
node dist/cli.js config resolve --root /path/to/game --keys automation,workflow
node dist/cli.js config get modes.rigor --root /path/to/game
node dist/cli.js config validate --root /path/to/game
node dist/cli.js config explain modes.rigor --root /path/to/game --json
node dist/cli.js config rigor --root /path/to/game --json
node dist/cli.js config schema --json
node dist/cli.js config resolve-code-root --root /path/to/game --json
node dist/cli.js qa compare --root /path/to/game --baseline baseline-records.json --json
node dist/cli.js qa baseline --root /path/to/game baseline-records.json --json
node dist/cli.js game check /path/to/game/prototypes/my-game --json
node dist/cli.js game provenance /path/to/game/prototypes/my-game --write --json
node dist/cli.js audit summary --root /path/to/game --limit 20 --json
```

`init` exits `0` on success, `2` for usage errors, and `1` for runtime or
filesystem failures. Its `--json` result includes `plan` and `migration` in
addition to the written and preserved paths. `status` is read-only. `doctor` and
`verify` are read-only aliases: both return `0` for `healthy` or `warnings` and
`1` for `failures` (details are in the First run section).

`config resolve` always prints a complete requested block when it succeeds and
notes degraded input such as a missing or empty config file. Dotted aliases
such as `--keys modes.rigor,modes.automation` resolve to the same labels as
`rigor,automation`; an unknown requested key is a usage error (`2`).
`config validate` exits `1` when the configuration has error diagnostics and
`0` otherwise; `config explain` exits `0` with the winning value and candidates,
even when the path is `unset`. All configuration read commands accept `--json`
as described under Configuration. Config commands also accept `--target` as an
alias for `--root`. `config schema` prints the derived `project.yaml` JSON
Schema document for editor integration.

The `qa` commands return `0` on a completed report, `1` for a failing
`validate`, explicit unknown `static` target, or `compare` with regressions or
missing entries, and `2` for usage errors. `qa record --allow-missing` bypasses
only the live-target existence check; corrupt or unsupported history is still
refused. The copied project launcher reports the version from its
initialization marker when no package manifest is present. `qa baseline`
returns `0` when it writes a snapshot and `1` when it refuses history.

## DSH adaptations

- Skills are served through `ctx.skills.registerProvider` and loaded on demand.
- `.dsh/` replaces upstream `.claude/` project paths; `AGENTS.md` replaces
  upstream `CLAUDE.md` guidance; DSH does not expand `@path` imports, so shared
  rules are merged into `.dsh/docs/studio-rules.md`.
- Claude-specific frontmatter fields (`allowed-tools`, `argument-hint`,
  `model`) are removed from the DSH skill catalog. DSH invocation policy uses
  `user-invocable` and `disable-model-invocation`.
- Tool instructions use DSH names such as `read`, `write`, `edit`, `grep`,
  `glob`, `bash`, `ask_user_question`, `subagent`, `web_search` and
  `web_fetch`. Windows users of DSH should use the equivalent `pwsh` tool for
  shell commands.
- `subagent_type` delegation syntax is replaced with packaged role cards.
- Config preprocessing is an explicit Node command, not a hidden shell step.
- Guardrails are implemented as native TypeScript Host listeners.
- Project-facing docs, baseline engine references, registries and repository
  hygiene files are installed at the project root from `studio/scaffold/`;
  existing files are never overwritten. `.dsh/` stays the managed runtime tree.
- The adapted QA harness uses `studio/qa/` as read-only packaged assets and
  keeps mutable history in `.dsh/qa-state/`. It requires neither Python nor awk.
- awesome and opengame content is adapted to DSH: `.claude/` paths become `.dsh/`,
  host installers and Claude/Codex manifests are dropped, bundled script paths
  become explicit `.dsh/skills/<name>/scripts/...` paths, and broken upstream
  repository links are neutralized. Source provenance and Apache-2.0 notices
  ship in `THIRD_PARTY_NOTICES.md`, `LICENSES/Apache-2.0.txt` and `.dsh/awesome/`
  and `.dsh/opengame/`.
- No files are written to `$DSH_HOME` by installation. The only global effect
  is the plugin row and the skill catalog it registers; the optional update
  cache lives under the user's cache directory, not in a project or `$DSH_HOME`.

The generated docs are honest about upstream-only mechanisms. See
`.dsh/docs/dsh-differences.md` after initialization.

## Limitations

- Upstream shell helpers are retained as upstream-derived studio assets. Some
  depend on POSIX tools, a browser, an installed game engine, `git`, Python, or
  project-local Node packages. Missing optional tools degrade or skip only the
  checks that need them; consult each helper's output.
- `references-save.sh` reports `not_assessed` by design: DSH does not expose
  the upstream runtime's session paste logs. When a workflow needs reference
  images, save them under `references/` yourself.
- Autonomous decision logging is a documented convention, not a shell helper.
  Skills check the resolved `modes.automation_always_ask` list and append
  decisions to the decision log with normal file tools.
- Prototype and web-engine workflows can run local builds or browser checks.
  Their upstream tooling may use npm inside the generated game project. DSH
  Game Studio's own repository and scripts use pnpm and TypeScript.
- DSH does not enforce a per-agent tool list or pin a model per role card.
- Warn-only upstream hooks become post-execute advisories in DSH: the action
  has already happened, so the text is corrective guidance rather than a
  pre-write prompt. Only blocking guards (read guard, shell/path denials,
  invalid staged data JSON) prevent dispatch. Generated-runtime protection
  covers file tools, not shell redirections.
- The Windows-only toast notification and the upstream statusline JSON
  protocol are not reproduced; DSH owns notifications and status display.
  Agent-transcript artifact inspection and the unwired upstream
  `log-instructions.sh` diagnostic have no direct DSH equivalent and are not
  native guardrails. Subagent lifecycle logging is generic rather than a
  role-name spawn tally.
- `.worktreeinclude` is not installed because DSH does not honor the upstream
  Claude worktree copy protocol. Configure worktree behavior in your DSH client.
- The QA harness is bundled and adapted for DSH. `qa static` and `qa audit` are
  deterministic; `qa spec` and `qa category` are semantic reviews performed by
  the model from bundled context and never execute the skill under review.
  Saved results are self-reported evidence, not proof of runtime behavior.
- awesome and opengame reference content keeps its original engine versions and
  optional-tool assumptions. Python checkers, engine CLI tools, Playwright,
  Pillow and platform SDKs are not bundled by the plugin; install them in the
  game project when a selected skill needs them. Hosted media generation,
  market publishing, MCP servers and OpenMotion/OpenDesign applications are not
  ported: use local/procedural assets and manual publishing handoffs.
- opengame runtime kits include Three.js and third-party helper files with their
  licenses under `.dsh/kits/opengame/`; binary 3D catalogs and hosted template
  services are intentionally not bundled.
- Configuration and the native QA harness use Node rather than Python. Some
  optional copied POSIX helpers still rely on bash, awk, Python, jq, browsers
  or engine toolchains; their own output reports missing optional tools.
- Upstream `settings.json` allow rules are not turned into automatic DSH
  approvals. DSH approval policy stays with the user's client; the plugin
  implements native deny policies and advisories only.
- Upstream-derived capabilities do not define the project's ceiling. Original
  DSH-first features are developed independently; only capabilities documented
  in this README are included in the current release.

## Development

```sh
pnpm install
pnpm run build
pnpm run typecheck
pnpm run typecheck:scripts
pnpm run test
pnpm run verify:content
pnpm run verify:package
pnpm run check:commits -- HEAD~1..HEAD
pnpm run check
```

`pnpm run check` runs the source type check, the scripts/tests type check, the
test suite, content verification and package verification. `typecheck:scripts`
runs `tsc` over `scripts/**/*.ts` and `tests/**/*.ts` using
`tsconfig.scripts.json`; it catches generator, verifier and test type errors
that the runtime-only build does not cover. Script and test tests must not
require a live DSH profile or external network access.

Fetch the pinned upstream reference and regenerate the adapted studio catalog:

```sh
pnpm run upstream:checkout
pnpm run generate:studio
pnpm run check:generated
```

The pinned upstream repository, version, commit, license and copyright live in
`scripts/lib/upstream-meta.ts`; the generator writes them to `upstream.lock.json`
and the verifiers check the lock and packaged manifest against them. Package
release metadata is read from `package.json` by package verification instead of
being duplicated in scripts.

`upstream:checkout` fetches all pinned reference commits into the ignored
`refers/Claude-Code-Game-Studios/`, `refers/awesome-gamedev-agent-skills/` and
`refers/opengame/` directories. Both `generate:studio` and its
read-only `check:generated` mode need those checkouts; a fresh clone without them
can still run `verify:content` from the packaged manifest. `generate:studio`
stages every generated file and the lock in a sibling directory, verifies byte
counts and hashes, then swaps `studio/` and `upstream.lock.json` into place,
rolling back on failure. `check:generated` (`port-upstream.ts --check`) writes
nothing; it rebuilds in memory, compares bytes against `studio/` and the lock,
lists missing, changed and extra files, and exits `1` on drift. Generated files
under `studio/` are committed so installing or packing the plugin never needs
the ignored `refers/` directory.

The compiled runtime under `dist/` is also committed. Git-hosted installations
load those files directly, so they must never be stale: after changing
`src/`, run `pnpm run build` and commit the regenerated `dist/` files in the
same change. CI rejects a committed runtime that does not match the source.

### Continuous integration

GitHub Actions runs on pushes to every branch, on pull requests (including
title edits), and on manual dispatch:

- `verify` runs on Ubuntu with Node.js 22 and the pnpm version pinned in
  `package.json`, installs with `--frozen-lockfile`, runs `pnpm run check`, and
  fails if `dist/` differs from the committed runtime.
- `generated-content` fetches the pinned upstream commit with
  `pnpm run upstream:checkout`, runs `pnpm run check:generated`, and asserts
  that `studio/` and `upstream.lock.json` are unchanged by the check.
- `smoke` runs on macOS and Windows with Node.js 22: source type check,
  scripts/tests type check, `pnpm run build`, unit tests (full suite on macOS,
  portable non-POSIX suite on Windows), and the committed-runtime check.
- `commit-messages` checks out full history, validates every commit in the
  push or pull-request range, and validates the pull request squash title.
  Branch-deletion events skip validation, and checkouts do not persist
  `GITHUB_TOKEN` credentials.

All third-party actions are pinned to full reviewed commit SHAs, and package
verification rejects floating tags. The workflow takes its pnpm and Node
versions from `package.json`.

### Source layout

| Path | Role |
|---|---|
| `src/index.ts` | DSH Host plugin entry |
| `src/dsh.ts` | Structural DSH Host contracts |
| `src/paths.ts` | Package paths, shared workspace constants and manifest version lookup |
| `src/skills/` | Native skill provider and frontmatter validation |
| `src/config/` | YAML subset reader, config resolver, engine table and root validation |
| `src/qa/` | Native static, audit, context, record, baseline comparison, trigger validation, validation and shared QA limits |
| `src/game/` | Native browser-game contract verifier and provenance manifest writer |
| `src/workspace/` | Initialization, refresh planning and pruning, markers, status and read-only `doctor` integrity checks |
| `src/hooks/` | Native DSH event guardrails, read/write/commit checks, orientation, updates, session archive and opt-in guard decision audit |
| `src/cli.ts` | Node command-line interface |
| `scripts/` | Upstream content and QA generators, awesome/opengame adapters, verification scripts and shared helpers under `scripts/lib/`; authored Node helpers under `scripts/authored/` |
| `dist/` | Committed compiled runtime used by Git URL installs |
| `studio/` | Generated packaged studio content, `qa/` harness assets, `awesome/` and `opengame/` metadata, `kits/` runtime helpers and `scaffold/` project files |
| `tests/` | Node test suites and shared temporary-directory helper |
| `locale/*.json`, `icon.svg` | Localized Plugin Manager metadata and artwork |

See [CONTRIBUTING.md](CONTRIBUTING.md) for the commit message standard and
contribution workflow.

## License and attribution

MIT. Copyright (c) 2026 Phạm Văn Định.

This project is independent of, and not affiliated with, Donchitos/Claude-Code-Game-Studios. Studio skills, role cards, rules, templates, helper scripts and the QA harness are adapted from Donchitos/Claude-Code-Game-Studios (MIT), copyright Donchitos and contributors. Reference skills, router, trigger data, runtime kits and game-production craft references are adapted from awesome-gamedev-agent-skills (Apache-2.0), copyright Abhishek Barali and contributors, and opengame (Apache-2.0). The full third-party notice covering all adapted material ships with the package in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md); the Apache-2.0 license text is in [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt). The adapted QA harness also retains its notice in `studio/qa/ATTRIBUTION.md`, packaged as `.dsh/qa/ATTRIBUTION.md` in initialized projects.
