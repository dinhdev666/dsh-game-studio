# DSH Game Studio Role Cards

This folder holds 49 role cards copied from Claude Code Game Studios v1.3.0 (upstream provenance) and adapted for DSH.
They describe the studio's roles, responsibilities, collaboration style and domain expertise.

## Role cards are prompts, not auto-loaded agents

DSH does not have upstream-runtime subagent types. A card is **not** registered as an agent and is not
selected by name by the runtime. The model reads the card and passes it to a delegation tool.

- **`subagent`** — start one subagent. Read the role card, put its text at the top of the prompt,
  then add the task, inputs, constraints and return contract.
- **`subagent_fork`** — start a subagent that inherits this conversation, when the caller wants
  that. Still include the role card and the specific task in the prompt.
- **workflow `agent()`** — for scripted fan-out over many independent items. Pass the role card
  text and item-specific facts in the prompt.

Example prompt shape:

```text
<contents of .dsh/agents/qa-tester.md>

Task: Write test cases for story-003 in production/epics/core/story-003-light-pickup.md.
Inputs: design/gdd/combat.md, docs/architecture/adr-003.md.
Return: the test-case list and any blocking questions. Do not write files outside the path I named.
```

## What changed from upstream

- **Frontmatter is only `name` and `description`.** Upstream `tools`, `model`, `maxTurns`,
  `memory`, `skills`, `disallowedTools` and `isolation` were upstream agent configuration. They are
  not grants or limits in DSH; the caller and runtime decide what a subagent may do.
- **No model pinning.** A card cannot request a particular model or context window.
- **`ask_user_question` is unavailable inside subagents.** When a card needs a user decision, it
  returns the question to its caller. The caller asks the user with `ask_user_question` and then
  continues or re-delegates.
- **Delegation uses role cards.** References that upstream wrote as a subagent-type selector now
  name the matching card in this folder. To delegate to it, read `.dsh/agents/<name>.md` and pass
  it as the prompt.
- **Tool names are DSH names:** `read`, `write`, `edit`, `grep`, `glob`, `bash`, `web_search`,
  `web_fetch`, `todo_write` and `subagent`. The shell tool is `pwsh` on Windows; translate shell
  syntax when running there.

## Card catalog

The 49 cards are the upstream roster: leadership, design, art and audio, programming, engine
specialists for Godot, Unity and Unreal, QA, production, release, localization, analytics,
security, accessibility and writing. Use the agent roster guidance in `../docs/agent-roster.md` to
pick a role. Engine specialists are chosen from the project's `project.yaml` engine and specialists
settings; a card that names a different engine does not make that engine active.

## Using a card directly in the main session

A session can read a card to adopt a role for a focused task. Adoption does not grant tools,
change the model or bypass the collaboration protocol. Role cards do not override project rules
or the user's instructions.
