# Model Selection Guidance

> **Adapted for DSH.** Upstream pinned provider-specific models on skills and agents with `model:` aliases.
> DSH Game Studio does not pin a model on a skill or a role card. This page keeps the task
> complexity guidance; it is advice for the person choosing a model, not a runtime guarantee.
> See [DSH differences](dsh-differences.md).

## What changed

- Skills in `.dsh/skills/` have no `model:` field. They run on whatever model the session uses.
- Role cards in `.dsh/agents/` have no `model:` field. A card is a prompt passed to `subagent`,
  `subagent_fork` or workflow `agent()`; the caller or DSH runtime decides which model runs it.
- The upstream aliases `haiku`, `sonnet`, `opus` and `inherit` are not part of the generated
  content. Upstream model names and prices are historical facts, not DSH configuration.

## Complexity guidance

Use the lightest model that reliably does the work. The tiers below describe the task, not a
required model id.

| Task shape | Suggested capability | Examples |
|---|---|---|
| Read-only status, formatting, simple lookups | Small/fast model | `/next-step`, `/sprint-status`, `/project-stage-detect` |
| Implementation, design authoring, single-system analysis | Balanced general model | Most authoring and coding skills, most specialist role cards |
| Multi-document synthesis, high-stakes phase gates, cross-system review | Strongest available model | `/architecture-review`, `/gate-check`, `/review-all-gdds`, director role cards |

When delegating, choose the model for the subagent if your DSH client offers that control.
Otherwise the subagent inherits the session model. A role card cannot request a different model,
a larger context window or a turn limit.

## Upstream tiers, for historical context

Upstream v1.3.0 assigned `haiku` to six read-only status skills, `opus` to three synthesis-heavy
skills (`/architecture-review`, `/gate-check`, `/review-all-gdds`), `sonnet` to the rest, and left
`/prototype` unpinned. For agents it pinned the three directors to `opus`, sixteen roles to
`sonnet`, and left thirty on `inherit`. None of those assignments is active in DSH Game Studio.
