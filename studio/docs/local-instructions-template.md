# Local Instructions Template

Personal preferences belong to you, not to the shared project. DSH Game Studio does not ship an
auto-loaded local instructions file equivalent. Use this page as a checklist for your own user-level
instructions or for a local notes file you keep out of version control.

If your DSH client loads a user-level instructions file, put these preferences there. If you keep
a personal notes file in the project, name it `AGENTS.local.md`, keep it gitignored, and tell your
assistant to read it when relevant; do not assume it is loaded automatically. Shared, always-on
rules belong in `AGENTS.md` or `.dsh/docs/studio-rules.md`.

```markdown
# Personal Preferences

## Model and Effort
- Choose the model and reasoning effort in the DSH client for the task at hand
- Do not expect a skill or role card to pin a model; none does

## Workflow Preferences
- Always run tests after code changes
- Compact or start a fresh session before context gets crowded
- Keep one task per session where practical

## Local Environment
- Shell: bash on macOS and Linux; pwsh on Windows
- IDE or editor: your choice
- Runtime config CLI: node .dsh/scripts/game-studio.mjs config resolve --keys <keys>

## Communication Style
- Keep responses concise
- Show file paths in code references
- Explain architectural decisions briefly

## Personal Shortcuts
- When I say "review", run /code-review on the last changed files
- When I say "status", show git status and sprint progress
```

## Setup

1. Copy the parts you want into your DSH user-level instructions, or into `AGENTS.local.md` if you
   keep a local notes file.
2. Add `AGENTS.local.md` and `.dsh/agent-memory/` to `.gitignore`. The root
   `.gitignore` written by the initializer already ignores them when the project
   had no ignore file.
3. Verify the shared project rules still live in `AGENTS.md` or `.dsh/docs/studio-rules.md`, not
   only in your local file.
