# DSH Game Studio

DSH Game Studio is an AI-assisted game development studio for DeepSeek
Harness. It combines adaptable studio workflows, specialist roles, path-scoped
standards, project-aware guardrails and native DSH integration, with a
foundation for independent, DSH-first features.

The studio catalog adapts
[Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios)
v1.3.0. DSH Game Studio is an independent project and is not limited to
upstream parity: native capabilities and original features can evolve on their
own release cycle.

The documentation and studio runtime are in English. Plugin Manager metadata
is localized for every language DSH ships with, plus Vietnamese. This is a
native, TypeScript-authored DSH bundle with no global installation step and no
machine-wide copy of studio files.

## What you get

| Area | Included |
|---|---|
| Skills | 78 studio skills, from onboarding and brainstorming through implementation, production, QA and release |
| Role cards | 49 specialist prompts for design, art, audio, narrative, engineering, QA, production, release and live operations |
| Rules | 14 path-scoped rule documents with a generated index |
| Studio docs | Templates, director gates, engine and genre references, workflow guides, and 60 project-facing reference documents |
| Studio QA | Adapted catalog, quality rubric, 124 behavioral specs and templates, driven by `/skill-test` and `/skill-improve` through the native `qa` CLI |
| Runtime | Native DSH skill provider, project-local initializer, Node configuration resolver, `qa` CLI, and project-scoped guardrails for reads, writes, commits, assets, registries, sessions and shell safety |
| Presentation | Localized plugin metadata for German, English, Spanish, French, Japanese, Portuguese, Russian, Vietnamese and Simplified Chinese, plus an original 36×36 controller icon in the DSH blue gradient family |

## Requirements

- DeepSeek Harness `0.3.0-rc.4` or a compatible `0.3.x` release (declared as
  `^0.3.0-rc.4`).
- Node.js 22 or newer for the plugin runtime and CLI.
- pnpm for developing this repository. Do not use npm here.
- Some upstream-derived studio helpers are POSIX shell scripts. Those helpers
  need `bash` and standard Unix tools, and run with DSH's `bash` tool on macOS
  and Linux. On Windows, use Git Bash or WSL for those helpers. The plugin's
  own skill provider, workspace initializer, CLI, configuration resolver, QA
  harness and guardrails are cross-platform Node code.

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
```

To refresh managed files from an updated installation:

```sh
node dist/cli.js init --target /path/to/game --refresh
```

`--refresh` overwrites the managed files under `.dsh` and the launcher with the
installed version. It still does not overwrite `project.yaml` or any
project-facing file installed at the root (`docs/**`, `design/**`, `src/**`,
`.gitignore`, `.gitattributes`, `production/.gdignore`,
`production/session-state/.gitkeep`). Back up local changes to `.dsh` studio files
before refreshing. Personal QA history under `.dsh/qa-state/` is not part of the
installed runtime and survives a refresh.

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

All 78 packaged skills are available through the native provider before a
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
```

`static` and `audit` are deterministic Node checks. `context` bundles a target,
its adapted spec or rubric section, and project guidance for model evaluation;
`record` validates a verdict and optional report before writing history.
Behavioral specs cover 75 canonical skills and 49 role cards; the three
intentional redirect aliases (`help`, `settings`, `changelog`) are reported as
exempt. Spec and category review read written instructions and do not prove
runtime behavior. The full upstream MIT notice for the adapted harness is in
`.dsh/qa/ATTRIBUTION.md`.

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
| Shell and git safety | `tools/pre-execute` | Denies `git commit --no-verify` / `-n`, any force push (`--force`, `-f`, `--force-with-lease`, or a `+` refspec), `git reset --hard`, forced `git clean`, recursive forced `rm` or PowerShell `Remove-Item -Recurse`, `sudo`, and world-writable `chmod 777`. Handles common chains, `cd`, `-C`, subshells and wrappers; uncertain constructs remain allowed. Ordinary non-force pushes are not blocked, including to `main`. |
| Sensitive paths | `tools/pre-execute` | Denies reading or modifying `.env*` files and denies text-tool edits of `.uasset` / `.umap` binary assets. |
| Generated-runtime protection | `tools/pre-execute` | Denies file-tool mutation of `.dsh/runtime/**`, `.dsh/scripts/game-studio.mjs`, and `.dsh/game-studio.json`. The denial explains how to run `init --refresh` instead. |
| Commit validation | `tools/pre-execute`, `tools/post-execute` | Blocks `git commit` when staged data JSON under `assets/`, `Assets/`, or `Content/` is invalid. After a commit command, appends warnings for missing GDD sections at `standard` / `full`, possible hardcoded gameplay values, `TODO`/`FIXME`/`HACK` without an owner tag, or a code root that could not resolve. Handles staged or `-a`/path-limited working-tree copies. |
| Write guard | `tools/pre-execute`, `tools/post-execute` | Snapshots targets before mutation. After success warns about overwriting never-overwrite files, invalid enum values or locked keys in project YAML, review-mode pinning, missing prototype headers, prototype/code-root boundary crossings, string edits while localization freeze is ACTIVE, and subagent writes outside the new-artifact exception. |
| Registry guard | `tools/pre-execute`, `tools/post-execute` | Compares `design/registry/entities.yaml` and `docs/architecture/tr-registry.yaml` before and after a write. Warns about removed entries, statuses outside the allowed vocabulary, and unreadable layout. Never deletes or renumbers anything. |
| Asset validation | `tools/post-execute` | After a write under `assets/`, `Assets/`, or `Content/`, reports invalid data JSON as a corrective advisory and warns on Godot asset filenames containing uppercase letters, spaces or hyphens. |
| Skill-change advisories | `tools/post-execute` | After a write under `.dsh/skills/<name>/`, reminds the model to run `/skill-test static <name>`. |
| Shell advisories | `tools/post-execute` | After a shell call, reminds about pushes to `main`, `master`, or `release/*`, and about `git tag`, `git merge`, `gh release`, `butler push`, and `steamcmd +run_app_build` actions. |
| Workspace context | `systemPrompt.context` | Adds the workspace guide plus bounded orientation for initialized sessions only: git branch and last five commits, resolved review mode, config notes, stage disagreement, active sprint/milestone, engine-reference mismatches, fresh-project or documentation-gap observations, a capped CHECKPOINT preview with branch warning, and an optional plugin update notice. |
| Lifecycle audit | `agent/created`, `agent/disposed` | Best-effort appends timestamp, agent id and event to `production/session-logs/agent-audit.log` for initialized projects. Audit failures never fail a session or tool call. |
| Session checkpoint archive | `agent/created`, `agent/turn-stopping` | On compaction resume (`source: compact`) appends to `production/session-logs/compaction-log.txt`. At root-agent turn end archives changed `active.md` and recent git activity by content hash to `session-log.md` without deleting `active.md`. `features.session_state: off` disables it. |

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
dsh-game-studio init [--target DIR] [--dry-run] [--refresh] [--json]
dsh-game-studio status [--target DIR] [--json]
dsh-game-studio config resolve [--keys a,b] [--root DIR] [SYSTEM]
dsh-game-studio config get PATH [--root DIR]
dsh-game-studio config resolve-code-root [--root DIR]
dsh-game-studio config resolve-test-root [--root DIR]
dsh-game-studio config rigor [--root DIR]
dsh-game-studio qa static [name|all|agent name] [--scope workspace|package] [--json]
dsh-game-studio qa audit [--scope workspace|package] [--json]
dsh-game-studio qa context <name> --mode spec|category [--scope workspace|package] [--json]
dsh-game-studio qa record <static|spec|category> <name> --verdict V [--date YYYY-MM-DD] [--report FILE|-]
dsh-game-studio qa validate [--scope workspace|package] [--json]
```

Examples:

```sh
node dist/cli.js init --target /path/to/game --json
node dist/cli.js status --target /path/to/game
node dist/cli.js config resolve --root /path/to/game --keys automation,workflow
node dist/cli.js config get modes.rigor --root /path/to/game
```

`init` exits `0` on success, `2` for usage errors, and `1` for runtime or
filesystem failures. `config resolve` always prints a complete requested block
and notes degraded input such as a missing or empty config file. Dotted aliases
such as `--keys modes.rigor,modes.automation` resolve to the same labels as
`rigor,automation`. The copied project launcher reports the version from its
initialization marker when no package manifest is present.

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
pnpm run test
pnpm run verify:content
pnpm run verify:package
pnpm run check:commits -- HEAD~1..HEAD
pnpm run check
```

Regenerate the adapted studio catalog from the pinned upstream reference:

```sh
pnpm run generate:studio
```

The pinned upstream revision lives in `scripts/port-upstream.ts` and is written
to `upstream.lock.json` by the generator and checked by the verifier. Generated
files under `studio/` are committed so installing or packing the plugin never
needs the ignored `refers/` directory. `pnpm run verify:content` validates the
packaged manifest without that directory; when the upstream checkout is
available locally, it also compares the packaged files against the upstream
tree.

The compiled runtime under `dist/` is also committed. Git-hosted installations
load those files directly, so they must never be stale: after changing
`src/`, run `pnpm run build` and commit the regenerated `dist/` files in the
same change. CI rejects a committed runtime that does not match the source.

### Source layout

| Path | Role |
|---|---|
| `src/index.ts` | DSH Host plugin entry |
| `src/dsh.ts` | Structural DSH Host contracts |
| `src/paths.ts` | Package paths, shared workspace constants and manifest version lookup |
| `src/skills/` | Native skill provider and frontmatter validation |
| `src/config/` | YAML subset reader, config resolver, engine table and root validation |
| `src/qa/` | Native static, audit, context, record and validation QA harness |
| `src/workspace/` | Initialization, markers and status |
| `src/hooks/` | Native DSH event guardrails, read/write/commit checks, orientation, updates and session archive |
| `src/cli.ts` | Node command-line interface |
| `scripts/` | Upstream content and QA generators, verification scripts and shared helpers under `scripts/lib/` |
| `dist/` | Committed compiled runtime used by Git URL installs |
| `studio/` | Generated packaged studio content, `qa/` harness assets and `scaffold/` project files |
| `tests/` | Node test suites and shared temporary-directory helper |
| `locale/*.json`, `icon.svg` | Localized Plugin Manager metadata and artwork |

See [CONTRIBUTING.md](CONTRIBUTING.md) for the commit message standard and
contribution workflow.

## License and attribution

MIT. Copyright (c) 2026 Phạm Văn Định.

This project is independent of, and not affiliated with, Donchitos/Claude-Code-Game-Studios. Studio skills, role cards, rules, templates, helper scripts and the QA harness are adapted from Donchitos/Claude-Code-Game-Studios (MIT), copyright Donchitos and contributors. The adapted QA harness retains the full upstream MIT notice in `studio/qa/ATTRIBUTION.md`, packaged as `.dsh/qa/ATTRIBUTION.md` in initialized projects.
