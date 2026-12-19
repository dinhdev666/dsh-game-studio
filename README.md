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
| Studio docs | Templates, director gates, engine references, workflow guides and genre references |
| Runtime | Native DSH skill provider, project-local initializer, Node configuration resolver, CLI and project-scoped guardrails |
| Presentation | Localized plugin metadata for German, English, Spanish, French, Japanese, Portuguese, Russian, Vietnamese and Simplified Chinese, plus an original 36×36 controller icon in the DSH blue gradient family |

## Requirements

- DeepSeek Harness `0.3.0-rc.4` or a compatible `0.3.x` release (declared as
  `^0.3.0-rc.4`).
- Node.js 22 or newer for the plugin runtime and CLI.
- pnpm for developing this repository. Do not use npm here.
- Some upstream-derived studio helpers are POSIX shell scripts. Those helpers
  need `bash` and standard Unix tools, and run with DSH's `bash` tool on macOS
  and Linux. On Windows, use Git Bash or WSL for those helpers. The plugin's
  own skill provider, workspace initializer, CLI, configuration resolver and
  guardrails are cross-platform Node code.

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
| `.dsh/scripts/` | Upstream shell helpers plus `game-studio.mjs` |
| `.dsh/runtime/` | Compiled TypeScript runtime used by `game-studio.mjs` |
| `.dsh/engines/`, `.dsh/genres/` | Engine and genre reference material |
| `.dsh/runtime-manifest.json` | Generated asset inventory, source paths and hashes |
| `.dsh/game-studio.json` | Marker identifying an initialized studio workspace |
| `project.yaml` | Studio configuration template, written only when the project has none |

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
installed version. It still does not overwrite `project.yaml`. Back up local
changes to studio files before refreshing.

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

## Native DSH guardrails

The Host bundle registers TypeScript listeners on DSH events. Guardrails are
project-scoped: they only act when the relevant session belongs to a workspace
with `.dsh/game-studio.json`. They do not use Claude Code's hook protocol and
do not spawn a hook daemon.

What is active today:

| Guardrail | DSH event | Behavior |
|---|---|---|
| Path-rule advisories | `tools/post-execute` | After a successful `write`, `edit`, `apply_patch`, or mutating `str_replace_editor` call, matches the changed project-relative paths against `.dsh/rules/*.md` `paths:` globs. Appends the full text of each matching rule to the model-visible tool result, preserving the original result. Rules are deduplicated per call. |
| Git safety | `tools/pre-execute` | Denies `git commit --no-verify` / `-n` and force pushes (`--force`, `-f`, `--force-with-lease`, or a `+` refspec) whose destination is `main` or `master` in the initialized project. Handles common command chains, `cd`, `-C`, subshells and wrappers; uncertain or dynamic constructs are conservatively allowed. |
| Generated-runtime protection | `tools/pre-execute` | Denies file-tool mutation of `.dsh/runtime/**`, `.dsh/scripts/game-studio.mjs`, and `.dsh/game-studio.json`. The denial explains how to run `init --refresh` instead. |
| Workspace context | `systemPrompt.context` | Adds a short workspace guide only when the session's effective directory is initialized. Uninitialized sessions receive nothing. |
| Lifecycle audit | `agent/created`, `agent/disposed` | Best-effort appends timestamp, agent id and event to `production/session-logs/agent-audit.log` for initialized projects. Audit failures never fail a session or tool call. |

The engine keeps no timers, daemons or global mutable state. Each registration
is disposed when the plugin unloads. Optional Host services are resolved
defensively, and every listener ignores uninitialized directories.

These are deliberate native equivalents, not a line-for-line reimplementation
of every upstream Claude Code hook. See [Limitations](#limitations).

## CLI

The package installs a `dsh-game-studio` binary and ships the same runtime as
`.dsh/scripts/game-studio.mjs` inside initialized projects.

```text
dsh-game-studio init [--target DIR] [--dry-run] [--refresh] [--json]
dsh-game-studio status [--target DIR] [--json]
dsh-game-studio config resolve [--keys a,b] [--root DIR] [SYSTEM]
dsh-game-studio config get PATH [--root DIR]
dsh-game-studio config resolve-code-root [--root DIR]
dsh-game-studio config rigor [--root DIR]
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
and notes degraded input such as a missing or empty config file.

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
- No files are written to `$DSH_HOME` by installation. The only global effect
  is the plugin row and the skill catalog it registers.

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
- The studio guardrails intentionally implement high-signal native checks.
  Upstream registry append-only validation, asset JSON and naming checks,
  staged-index commit scans, oversized-read guards, config/freeze/subagent
  write advisories and skill-change notifications are not ported. Generated
  file protection covers file tools, not shell redirections. Upstream registry
  helpers may still be available as explicit studio scripts.
- The upstream maintainer-only `studio-tests` harness, specs, rubrics and
  catalog are not shipped. `/skill-test` and `/skill-improve` are adapted to
  static review only and say so when an upstream fixture is unavailable.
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
| `src/config/` | YAML subset reader and config resolver |
| `src/workspace/` | Initialization, markers and status |
| `src/hooks/` | Native DSH event guardrails |
| `src/cli.ts` | Node command-line interface |
| `scripts/` | Upstream content generator, verification scripts and shared helpers under `scripts/lib/` |
| `dist/` | Committed compiled runtime used by Git URL installs |
| `studio/` | Generated packaged studio content |
| `tests/` | Node test suites and shared temporary-directory helper |
| `locale/*.json`, `icon.svg` | Localized Plugin Manager metadata and artwork |

See [CONTRIBUTING.md](CONTRIBUTING.md) for the commit message standard and
contribution workflow.

## License and attribution

MIT. Copyright (c) 2026 Phạm Văn Định.

This project is independent of, and not affiliated with, Donchitos/Claude-Code-Game-Studios. The skill text shared with upstream is adapted from Donchitos/Claude-Code-Game-Studios (MIT), copyright Donchitos and contributors.

The adapted upstream material remains under the upstream MIT terms:

<details>
<summary>Upstream MIT license</summary>

```text
MIT License

Copyright (c) 2026 Donchitos and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>
