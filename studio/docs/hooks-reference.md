# Studio Guardrails and the Upstream Hook Reference

> **Upstream reference only.** Upstream Claude Code Game Studios wired Bash hook scripts through a
> upstream-runtime settings file. DSH Game Studio replaces them with native TypeScript studio guardrails.
> This page summarizes the upstream design so the guardrail mapping is intelligible; it does not
> claim that any upstream hook name, event, JSON payload or exit code is active in DSH. The exact
> behavior of the native guardrails is documented in the project README. See
> [DSH differences](dsh-differences.md).

## What DSH ships

DSH Game Studio ships **studio guardrails**, implemented as native TypeScript checks that are
active in initialized workspaces. They are not shell scripts and are not configured through a
`settings.json` file in this pack. The runtime pack's `.dsh/scripts/` directory contains deterministic file helpers that a
skill invokes explicitly; none of them is an event hook.

This page deliberately describes capabilities generically; the project README is the authority
for exact behavior and limits:

- file and path checks before a write or commit;
- configuration and schema observations;
- session-state and checkpoint reminders;
- asset and registry observations where the project enables them.

The README is the authority for which guardrails fire, on which events, and what they report.

## Upstream hooks and what they did

The upstream pack shipped sixteen Bash scripts under its hooks folder plus a `statusline.sh`.
They covered commit and push validation, write and read checks, asset validation, agent audit
logging, session start/stop and context-compaction bookkeeping. The upstream pages under
`hooks-reference/` retain their detailed descriptions as historical reference, each with this
banner.

Two upstream design lessons are preserved in the generated skills and rules:

1. **Observations, not verdicts.** A helper reports what it found and why a check did not run;
   the calling skill applies the project's modes and overrides.
2. **A skipped check announces itself.** Missing input or an unresolved code root must appear in
   the output as `NOT ASSESSED` or an equivalent, never as a silent pass.

## Migration mapping

| Upstream mechanism | DSH Game Studio |
|---|---|
| Upstream `settings.json` hook wiring | Native TypeScript studio guardrails; see README |
| Bash `validate-*` hooks | Guardrail equivalents where implemented; otherwise the rule and skill checks remain in prose |
| Bash `session-start.sh` / `session-stop.sh` | Session checkpoint guidance in `context-management.md`; guardrail behavior is runtime-owned |
| Upstream Bash config helper | `node .dsh/scripts/game-studio.mjs config resolve --keys ...` |
| `statusline.sh` | No studio statusline is shipped; use the DSH client's own status display |
| Upstream agent-memory hook enforcement | Path-scoped rule `.dsh/rules/agent-memory.md` plus studio guardrails |

## Historical detail

The upstream event schemas and sample scripts are kept under `hooks-reference/` for readers who
need to understand the original design. They are not installation instructions. Code samples
there use the upstream layout with the runtime prefix normalized to `.dsh/`; the active DSH pack
does not ship `.dsh/hooks/`.
