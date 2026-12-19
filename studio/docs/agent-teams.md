# Parallel Work and Delegation

> **Adapted for DSH.** Upstream's experimental "Agent Teams" feature is not part of
> DSH Game Studio. This page describes how to get parallel work done with the mechanisms DSH has:
> role cards passed to `subagent`, `subagent_fork` and workflow `agent()`. See
> [DSH differences](dsh-differences.md).

## What replaced upstream agent teams

Upstream described multiple independent sessions coordinated through a shared task
list, enabled by a runtime-specific environment variable. DSH has no such feature switch and no
shared upstream task list. The generated skills therefore use ordinary subagents.

- **Role cards are prompts.** Read `.dsh/agents/<name>.md` and pass its contents as the prompt.
- **Use `subagent` or `subagent_fork`** for independent workstreams. Issue independent calls
  together when your DSH client supports parallel subagents; otherwise run them in sequence.
- **Use workflow `agent()`** for scripted fan-out across many independent items. See DSH's
  workflow documentation for the script shape; the studio does not ship a workflow runner.
- **Give each subagent full context.** Subagents do not inherit the parent's conversation. Include
  the paths, constraints, role card and return contract in the prompt.

## When parallel work helps

- Work spans multiple subsystems that will not touch the same files.
- Each workstream is large enough to benefit from a separate context window.
- A lead role (technical-director, producer, qa-lead) is coordinating independent reviews or
  implementations.

## When it does not

- One workstream's output is required as input for another: run those in sequence.
- The task fits comfortably in one session's context.
- The workstreams would edit the same files. Split write scopes explicitly before delegating.

## Limits to state honestly

- There is no shared task board owned by the studio pack. Coordination happens through files,
  the parent's prompts and the caller collecting subagent results.
- A subagent cannot ask the user a question with `ask_user_question`. It must return the question
  to the caller, which asks the user and then resumes or re-delegates.
- Role cards do not pin models, tools or turn limits.
- Cost and latency grow with each independent subagent; parallel is not free.
