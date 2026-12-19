# Rules Reference

Rules in `.dsh/rules/` carry `paths:` frontmatter. The native studio guardrails can match those
globs to files a task touches; the pack does not auto-load rules the way the upstream runtime did. Read
`.dsh/rules/INDEX.md` for the file-to-glob map, and read a rule directly when its paths match the
work in front of you.

## How rules are used here

- **Path-scoped rules.** A rule applies when a touched path matches one of its `paths:` globs.
- **The guardrails decide enforcement.** Native TypeScript guardrails may warn or block according
  to the project's configuration. Exact behavior is documented in the project README.
- **Prose still matters.** A rule states standards the model should follow even when no guardrail
  fires. It is not a substitute for tests or review.
- **Always-on conventions** live in `studio-rules.md`, not in a rule file.

## Rule files

| File | Globs | Purpose |
|---|---|---|
| `agent-memory.md` | `.dsh/agent-memory/**` | The one place an agent may write without asking, and why absence must never become durable "memory" |
| `ai-code.md` | `src/ai/**`, engine AI folders | AI budgets, data-driven tuning, debuggability |
| `data-files.md` | JSON data roots | Valid JSON, schemas, naming |
| `design-docs.md` | `design/gdd/**` | The 8 GDD sections and workflow tiers |
| `engine-code.md` | `src/core/**`, engine core folders | Allocation, threading, dependency direction |
| `gameplay-code.md` | gameplay code roots | Data-driven values, delta time, UI decoupling |
| `narrative.md` | `design/narrative/**` | Canon levels, voice, localization readiness |
| `network-code.md` | networking code roots | Server authority, versioning, prediction |
| `prototype-code.md` | `prototypes/**` | Prototype headers, isolation, throwaway status |
| `scene-files.md` | engine scene and asset files | Edit scenes in the editor, not by hand |
| `shader-code.md` | shader roots | Naming, performance, portability |
| `skill-authoring.md` | `.dsh/skills/**`, `.dsh/agents/**` | The five obligations for checks and gates |
| `test-standards.md` | test roots | Test naming, structure and evidence |
| `ui-code.md` | UI code roots | UI architecture, accessibility and data flow |

## Adding a rule

1. Create `.dsh/rules/<name>.md` with `paths:` globs and a short English body.
2. Add it to `.dsh/rules/INDEX.md`.
3. State what a reader should do, not only what is forbidden.
4. If the rule needs enforcement, check whether a studio guardrail covers it; do not assume a
   hook exists.
