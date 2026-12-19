# Agent Coordination Rules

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
