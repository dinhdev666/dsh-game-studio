# Rules Index

Rules in this folder carry `paths:` frontmatter. The native studio guardrails can match those
globs against files a task touches. The pack does not auto-load rules the way the upstream runtime did:
read the matching rule when its paths apply, and rely on the guardrails (documented in the
project README) for enforcement where implemented.

| Rule file | `paths:` globs |
|---|---|
| [`agent-memory.md`](agent-memory.md) | `.dsh/agent-memory/**` |
| [`ai-code.md`](ai-code.md) | `src/ai/**`, `Assets/**/{AI,Ai,ai}/**/*.cs`, `Source/**/{AI,Ai,ai}/**/*.{h,cpp}` |
| [`data-files.md`](data-files.md) | `assets/data/**/*.json`, `data/**/*.json`, `Assets/**/{Data,data}/**/*.json`, `Content/**/{Data,data}/**/*.json` |
| [`design-docs.md`](design-docs.md) | `design/gdd/**` |
| [`engine-code.md`](engine-code.md) | `src/core/**`, `Assets/**/{Core,core}/**/*.cs`, `Source/**/{Core,core}/**/*.{h,cpp}` |
| [`gameplay-code.md`](gameplay-code.md) | `src/gameplay/**`, `src/game/**`, `Assets/**/{Gameplay,gameplay}/**/*.cs`, `Source/**/{Gameplay,gameplay}/**/*.{h,cpp}` |
| [`narrative.md`](narrative.md) | `design/narrative/**` |
| [`network-code.md`](network-code.md) | `src/networking/**`, `Assets/**/{Networking,networking,Network,network}/**/*.cs`, `Source/**/{Networking,networking,Network,network}/**/*.{h,cpp}` |
| [`prototype-code.md`](prototype-code.md) | `prototypes/**` |
| [`scene-files.md`](scene-files.md) | `**/*.tscn`, `**/*.tres`, `**/*.unity`, `**/*.prefab`, `Assets/**/*.asset` |
| [`shader-code.md`](shader-code.md) | `assets/shaders/**`, `**/*.gdshader`, `Assets/**/*.{shader,hlsl,cginc,compute,shadergraph}`, `Shaders/**`, `**/*.{usf,ush}` |
| [`skill-authoring.md`](skill-authoring.md) | `.dsh/skills/**`, `.dsh/agents/**` |
| [`test-standards.md`](test-standards.md) | `tests/**`, `Assets/Tests/**/*.cs`, `Source/**/Tests/**/*.{h,cpp}` |
| [`ui-code.md`](ui-code.md) | `src/ui/**`, `Assets/**/{UI,Ui,ui}/**/*.cs`, `Source/**/{UI,Ui,ui}/**/*.{h,cpp}` |

`agent-memory.md` and `skill-authoring.md` target studio files; the remaining rules target game-project files.
