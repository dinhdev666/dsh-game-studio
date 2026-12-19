# Context Management

Context is the most critical resource in a session. Manage it actively.

## File-backed state is the primary strategy

**The file is the memory, not the conversation.** Conversations are compacted or lost; files
persist.

### Session state file

Maintain `production/session-state/active.md` as a living checkpoint. Update it after each
significant milestone:

- a design section approved and written to file;
- an architecture decision made;
- an implementation milestone reached;
- test results obtained.

Create it from `.dsh/docs/templates/session-state.md`. The template defines two regions:

| Region | Who reads it | Rule |
|---|---|---|
| `<!-- STATUS -->` … `<!-- /STATUS -->` | a status display, if one is configured | keep the markers even when empty |
| `<!-- CHECKPOINT -->` … `<!-- /CHECKPOINT -->` | the next session, including after compaction | overwrite, never append; keep under about 25 lines |
| Everything after `<!-- /CHECKPOINT -->` | humans and an agent that wants detail | free-form |

The checkpoint holds the current task, the next step, what it is blocked on, files in progress
and open questions. Write it so a cold reader can resume without opening anything else.

### Rotation

When the narrative passes about 200 lines, rotate it into `production/session-logs/`:

```bash
bash .dsh/scripts/rotate-session-state.sh
```

The checkpoint stays, the narrative is appended to a dated log and nothing is deleted. The
script supports `--dry-run`.

### Status block

When the project is in Production, Polish or Release, keep a small structured block for whichever
status display you use:

```markdown
<!-- STATUS -->
Epic: Combat System
Feature: Melee Combat
Task: Implement hitbox detection
<!-- /STATUS -->
```

The fields are optional. Remove or empty the block when no focus exists.

After compaction, a crash or a fresh session, read the state file first. DSH has no `/clear`
command to model this: start a new session and read the checkpoint.

### Incremental file writing

For multi-section documents:

1. Ask to create the file and create it with every section header and empty bodies.
2. Discuss and draft one section at a time.
3. Write each approved section immediately.
4. Update the session state after each section.
5. Once a section is written, earlier discussion about it can be compacted safely.

This keeps the context window holding the current section's discussion, not the whole document's
history.

## Proactive compaction

- Compact at about 60–70% context usage, not only at the limit.
- Start a fresh session between unrelated tasks, or after two failed correction attempts.
- Natural points: after writing a section, after a commit, after finishing a task.
- Focused compaction: ask for a summary focused on the current task, with earlier sections on disk.

## Context budgets

| Task type | Typical startup budget |
|---|---|
| Read or review | about 3k tokens |
| Implement one feature | about 8k tokens |
| Multi-system refactor | about 15k tokens |

## Deterministic helpers

The cheapest context saving is not summarizing a document; it is not reading it at all. When a
question has a deterministic answer, a helper script should answer it.

| Location | Purpose | Invoked by |
|---|---|---|
| `.dsh/scripts/` | manual deterministic helpers | `bash .dsh/scripts/<name>.sh` |
| Studio guardrails | event-driven checks provided by DSH | the DSH runtime |

The pack does not ship shell event hooks. Skills call helper scripts explicitly.

Two rules for helpers:

1. **Run them as plain commands.** Skills do not pre-approve tool calls in DSH; ask the user when
   a new command needs permission.
2. **Emit observations, not verdicts.** A script reports what is on disk and why a check could
   not run; the caller applies modes and overrides.

## Subagent delegation

Use subagents for research and exploration that would consume more than about 5k tokens of file
reads, or when investigating across many files.

- Subagents do not inherit conversation history; include full context in the prompt.
- Pass the relevant role card from `.dsh/agents/` as part of the prompt.
- Use direct reads when you know exactly which one or two files to check.

## Compaction instructions

Preserve in the summary:

- the state-file path;
- files modified and why;
- architectural decisions and rationale;
- active sprint tasks and status;
- subagent invocations and outcomes;
- test results and specific failures;
- unresolved blockers or questions;
- the current task and step;
- which document sections are on disk and which are still in progress.

After compaction, read `production/session-state/active.md` and the files being worked on. The
files contain the decisions.

## Recovery after a crash

1. Read `production/session-state/active.md`.
2. Read the partially completed files it lists.
3. Continue from the next incomplete section or task.
4. If the checkpoint is missing, read the output files' skeletons and reconstruct the next step
   from disk; report that the checkpoint was missing rather than guessing.
