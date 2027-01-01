# Directory Structure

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
