# DSH Game Studio Rules

This is the always-on rule set for DSH Game Studio, adapted from Claude Code Game Studios v1.3.0.
DSH does not expand `@path` imports, so the guides the upstream root instructions imported
(directory structure, coordination rules and coding standards) are merged here in full.

- This file is the merged reference. If you want these rules loaded automatically, copy the parts
  you need into your project's `AGENTS.md`, or ask DSH to read `.dsh/docs/studio-rules.md`.
- Role cards in `.dsh/agents/` are prompts for `subagent`, `subagent_fork` or workflow `agent()`;
  they are not auto-loaded agents. No role card and no skill pins a model.
- `ask_user_question` is available in the main session, not inside subagents.
- The shell tool is `bash` on POSIX and `pwsh` on Windows. Native TypeScript studio guardrails are
  documented in the project README. See `dsh-differences.md` for every runtime change.

## Studio Overview

Indie game development is managed through 49 coordinated role cards. Each role owns a specific
domain, enforcing separation of concerns and quality. A session adopts a role by reading its card
and either working in that role or delegating the card to a subagent.

### Technology Stack

The starter `project.yaml` describes the project. The game's technology stack is recorded in
`project.yaml` (engine, language, build and asset settings) and, when the project keeps one, in
the Technology Stack section of `AGENTS.md`.

- **Engine**: set by `/setup-engine` (Web, Godot 4, Unity or Unreal Engine 5)
- **Language**: set by `/setup-engine` (TypeScript, GDScript, C#, C++, Blueprint)
- **Version Control**: Git with trunk-based development
- **Build System** and **Asset Pipeline**: recorded in `project.yaml` `commands` and naming settings

Engine-specialist role cards exist for Godot, Unity and Unreal, with dedicated sub-specialists.
Use the set matching the engine recorded in `project.yaml`.

### Engine Version Reference

```markdown
<!-- ENGINE-REFERENCE-IMPORT: /setup-engine writes the chosen engine's reference path
     below this marker as plain text, for example:
     Engine reference: docs/engine-reference/godot/VERSION.md (read on demand)
     DSH does not expand @ imports, so no @docs/... line is used here. -->
```

Skills that need the pinned version read `docs/engine-reference/<engine>/VERSION.md` on demand.
Updating a root `AGENTS.md` is optional; when the project has one, `/setup-engine` keeps its
Technology Stack and marker in step with `project.yaml`.

### Technical Preferences

`project.yaml` at the project root is the primary config store: engine, specialists, naming,
platform, performance, modes. Skills resolve it with
`node .dsh/scripts/game-studio.mjs config resolve --keys ...` (see `config-resolution.md`).

`.dsh/docs/technical-preferences.md` is the **legacy fallback**, read on demand when a key is
absent from `project.yaml`. It is not imported here: before `/setup-engine` runs it is mostly
`[TO BE CONFIGURED]` placeholders, and after it runs `project.yaml` holds the real values.

## Collaboration Protocol

**User-driven collaboration, not autonomous execution.** Every task follows:
**Question → Options → Decision → Draft → Approval**.

- Agents MUST ask "May I write this to [filepath]?" before using write/edit tools
  (exempt: `active.md` appends, agent memory, and a subagent's new file at the path its
  orchestrating skill named; see `rules/agent-memory.md`).
- Agents MUST show drafts or summaries before requesting approval.
- Multi-file changes require explicit approval for the full changeset.
- No commits without user instruction.
- A skipped or dismissed question is not an answer: act on nothing, re-ask in plain text and wait.
- Started outside the studio's workspace? Say so first: studio guardrails apply only where the
  workspace is initialized and the runtime activates them.

For the full reasoning and examples, see the upstream collaborative-design protocol as summarized
by `automation-modes.md` and `settings-guidance.md` in this folder.

## Context Management

Read `context-management.md` on demand. Two conventions are load-bearing:

- **`production/session-state/active.md` is the session checkpoint.** The file is the memory, not
  the conversation. Read it first after compaction, a crash or a new session.
- **Helpers in `.dsh/scripts/` emit observations, never verdicts.** A helper that scores or judges
  will eventually contradict a mode or override it cannot see.

## Directory Structure

```text
/
├── AGENTS.md                    # Project instructions, when the project has one
├── project.yaml                 # Machine-readable project config (source of truth)
├── project.local.yaml           # Personal overrides (gitignored)
├── .dsh/                        # Initialized studio runtime
│   ├── skills/                  # 163 skills and their references
│   ├── agents/                  # 49 role cards and README
│   ├── rules/                   # 14 path-scoped rules and INDEX.md
│   ├── docs/                    # Guides, templates, studio rules
│   ├── scripts/                 # Deterministic helper scripts + game-studio.mjs CLI
│   ├── engines/                 # Engine table and Web starter assets
│   ├── genres/                  # Genre sheets and chipsets
│   └── agent-memory/            # Per-agent working memory (gitignored)
├── <code root>/                 # Game source; path is engine-specific
├── assets/                      # Art, audio, VFX, shaders, data
├── design/                      # GDDs, narrative, levels, balance
├── docs/                        # Technical docs and engine references
├── tests/                       # Unit, integration, performance, playtest
├── tools/                       # Build and pipeline tools
├── prototypes/                  # Throwaway and one-shot games
└── production/                  # Sprints, milestones, releases, session state
```

## The code root is engine-specific

| `engine.name` | Code root | Why |
|---|---|---|
| **Godot** | `src/` | Godot loads from `res://` anywhere under the project root |
| **Unity** | `Assets/` | Unity compiles only `Assets/` and `Packages/` |
| **Unreal** | `Source/<Module>/` | UnrealBuildTool discovers modules under `Source/` |
| **Web** | `src/` | Vite builds what `index.html` imports |

Resolve the code root from `engine.name` before writing source. `engine.code_root` overrides the
table. Ask `node .dsh/scripts/game-studio.mjs config resolve-code-root` when unsure; an unresolved
root is reported, never silently treated as `src/`.

Tests follow the same rule: Godot `tests/unit/` and `tests/integration/`; Unity
`Assets/Tests/EditMode/` and `Assets/Tests/PlayMode/`; Unreal
`Source/<Module>/Private/Tests/`; Web `tests/unit/` and `tests/integration/`.

## Studio files

The runtime pack under `.dsh/` is replaced on refresh. Put project content outside it: design
documents, source, assets, production records and your own instructions. `.dsh/project.yaml` is
not used; the workspace initializer copies the template to the project root only when the project
has no `project.yaml`.

## Coordination Rules

These rules apply to role cards and any subagents a session starts.

1. **Vertical delegation.** Leadership roles delegate to department leads, who delegate to
   specialists. Do not skip a tier for a complex decision.
2. **Horizontal consultation.** Roles at the same tier may consult each other but must not make
   binding decisions outside their domain.
3. **Conflict resolution.** When two roles disagree, escalate to the shared parent. With no shared
   parent, escalate to `creative-director` for design conflicts or `technical-director` for
   technical conflicts.
4. **Change propagation.** When a design change affects multiple domains, the `producer` role
   coordinates propagation.
5. **No unilateral cross-domain changes.** Never modify files outside a role's designated
   directories without explicit delegation.
6. **Read design docs by section.** Find a heading with `grep` (pattern `^#`, content mode) and
   read that range with `read` and offset/limit. Read a whole doc only when the task needs all of
   it, and say why.
7. **Nothing goes upstream.** Never file, open or comment on an issue or pull request in an
   engine, plugin or vendor repository, even when asked. Write a draft and let the user submit it.

## Delegation in DSH

- Role cards are prompts, not auto-loaded agents. Read the card and pass it to `subagent`,
  `subagent_fork` or workflow `agent()`.
- Subagents do not inherit this conversation. Put the role card, paths, constraints and return
  contract in the prompt.
- `ask_user_question` is unavailable inside a subagent. The subagent returns questions to its
  caller; the caller asks the user.
- No role card pins a model, tool grant or turn limit. The caller and the DSH runtime decide what
  a subagent may use.
- Read `agent-teams.md` for parallel-delegation guidance and `model-tiers.md` for model-selection
  advice. Neither is an upstream agent-team or model-pin feature.

## Parallel work protocol

When an orchestration skill delegates independent work:

1. Issue all independent subagent calls before waiting for any result, when the runtime supports
   parallel calls.
2. Collect all results before proceeding to dependent phases.
3. If any result is BLOCKED, surface it immediately; do not silently skip it.
4. Always produce a partial report when some work completes and some blocks.

## Coding Standards

- All game code must include doc comments on public APIs
- Architecture decisions are recorded as ADRs in `docs/architecture/`. **How many is
  set by `modes.workflow`** — all ADRs at `full`, *critical* ADRs only at `standard`,
  and none required at `minimal`, where the decision log and `design/game-brief.md`
  carry the rationale instead. See `.dsh/docs/workflow-modes.md`.
- Gameplay values must be data-driven (external config), never hardcoded
- All public methods must be unit-testable (dependency injection over singletons)
- Commits must reference the relevant design document or task ID
- **Commit messages**: Use Conventional Commits format — `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`. Reference the story or task ID in the body (e.g., `Story: EPIC-001-S02`).
- **Verification-driven development**: Write tests first when adding gameplay systems.
  For UI changes, verify with screenshots. Compare expected output to actual output
  before marking work complete. Every implementation should have a way to prove it works.
- **A parse check is not a run.** Every story that changes something
  player-observable is launched and observed before it closes, and the
  observation is a retained screenshot in `production/qa/evidence/`. Procedure
  per engine: `.dsh/docs/run-and-observe.md`. Not waived at
  `qa.level: minimal` — tests are, the look is not.

# Design Document Standards

- All design docs use Markdown
- Each mechanic has a dedicated document in `design/gdd/`
- **How many of the 8 sections are required depends on `modes.workflow`** —
  all 8 at `full`, 5 (+ Formulas when the system defines numeric rules — rates,
  curves, thresholds, costs; the system's `Category` is a hint, not the test) at
  `standard`, and no
  GDD at all at `minimal`, where `design/game-brief.md` is the design record.
  See `.dsh/docs/workflow-modes.md`. The 8 sections:
  1. **Overview** -- one-paragraph summary
  2. **Player Fantasy** -- intended feeling and experience
  3. **Detailed Rules** -- unambiguous mechanics
  4. **Formulas** -- all math defined with variables
  5. **Edge Cases** -- unusual situations handled
  6. **Dependencies** -- other systems listed
  7. **Tuning Knobs** -- configurable values identified
  8. **Acceptance Criteria** -- testable success conditions
- Balance values must link to their source formula or rationale

# Testing Standards

## Test Evidence by Story Type

All stories must have appropriate test evidence before they can be marked Done:

| Story Type | Required Evidence | Location | Default Gate Level |
|---|---|---|---|
| **Logic** (formulas, AI, state machines) | Automated unit test — must pass | `tests/unit/[system]/` | BLOCKING |
| **Integration** (multi-system) | Integration test OR documented playtest | `tests/integration/[system]/` | BLOCKING |
| **Visual/Feel** (animation, VFX, feel) | Retained screenshot + lead sign-off | `production/qa/evidence/` | BLOCKING |
| **UI** (menus, HUD, screens) | Retained screenshot of each screen touched | `production/qa/evidence/` | BLOCKING |
| **Config/Data** (balance tuning) | Smoke check pass | `production/qa/smoke-[date].md` | ADVISORY |

The **Default Gate Level** applies when `testing.strict` is not set in
`project.yaml`. A project may override it per test type: `testing.strict.logic`,
`.integration`, `.visual`, `.ui`, and `.config` each take `true` (BLOCKING) or
`false` (ADVISORY). `/story-done`, `/story-readiness`, `/dev-story`,
`/gate-check`, and `/smoke-check` resolve the effective level from that setting,
falling back to the defaults above when it is absent.

> **Why Visual and UI block.** "Retained" is load-bearing — the screenshot must
> still be on disk in `production/qa/evidence/` when the story is closed. One
> that was captured and discarded is an assertion, not evidence. These two rows
> block because for a game the way it looks *is* the product: an advisory visual
> gate gets deferred in favour of whatever does block, and the result is a
> well-tested game that looks wrong.

> **Exception — `/smoke-check`.** The ADVISORY default for **Config/Data** above
> applies to *per-story evidence* gates. `/smoke-check` is a build-health gate,
> not a per-story evidence gate, so its own unset default for
> `testing.strict.config` is **BLOCKING**. The two defaults differ on purpose.

## Automated Test Rules

- **Naming**: per engine — `.dsh/rules/test-standards.md`
- **Determinism**: Tests must produce the same result every run — no random seeds, no time-dependent assertions
- **Isolation**: Each test sets up and tears down its own state; tests must not depend on execution order
- **No hardcoded data**: Test fixtures use constant files or factory functions, not inline magic numbers
  (exception: boundary value tests where the exact number IS the point)
- **Independence**: Unit tests do not call external APIs, databases, or file I/O — use dependency injection

## What NOT to Automate

- Visual fidelity (shader output, VFX appearance, animation curves)
- "Feel" qualities (input responsiveness, perceived weight, timing)
- Platform-specific rendering (test on target hardware, not headlessly)
- Full gameplay sessions (covered by playtesting, not automation)

## CI/CD Rules

- Automated test suite runs on every push to main and every PR
- No merge if tests fail — tests are a blocking gate in CI
- Never disable or skip failing tests to make CI pass — fix the underlying issue
- Engine-specific CI commands:
  - **Godot**: `godot --headless -s -d --remote-debug tcp://127.0.0.1:0 res://addons/gdUnit4/bin/GdUnitCmdTool.gd -a res://tests --ignoreHeadlessMode`
  - **Unity**: `game-ci/unity-test-runner@v4` (GitHub Actions)
  - **Unreal**: headless runner with `-nullrhi` flag
