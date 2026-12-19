---
name: skill-improve
description: "Improve a studio skill through a review-fix-recheck loop. Uses the bundled static review because upstream spec fixtures are not shipped."
user-invocable: true
---

# Skill Improve

Runs a review → fix → recheck → keep or revert loop on one skill under `.dsh/skills/`. Arguments
are the text supplied with the command.

> **Upstream harness not bundled.** The upstream `studio-tests/` specs and category rubrics are not
> part of the DSH runtime pack. This skill uses the static checks in `/skill-test` as its signal.
> A better static review means a clearer, DSH-compatible skill file, not proof that it behaves
> better at runtime.

Run `node .dsh/scripts/game-studio.mjs config resolve --keys automation` first and follow
`.dsh/docs/automation-modes.md` for approval and logging.

## Phase 1: Parse and locate

Read the skill name from the supplied text. If missing, print `Usage: /skill-improve [skill-name]`
and stop. Verify `.dsh/skills/<name>/SKILL.md` exists; otherwise say "Skill '<name>' not found."

## Phase 2: Baseline

Run the static review from `/skill-test static <name>` (read its instructions or invoke it through
the skill tool). Record the number of FAIL, WARN and NOT ASSESSED rows and which checks produced
them. If the file cannot be read, stop: a missing baseline is not zero failures.

If there are no FAIL or WARN rows, report "This skill already passes the static review. No
improvements needed." unless the user explicitly asked for a review-only pass.

## Phase 3: Diagnose

Read `.dsh/skills/<name>/SKILL.md` and every file under the skill's `references/` folder. For each
FAIL or WARN, name the exact file and gap. Show the diagnosis before proposing changes.

## Phase 4: Propose and approve

Write a targeted fix for each finding. Show before/after excerpts and name every file changed. Ask:
"May I write this improved version to `.dsh/skills/<name>/SKILL.md`?" If the user says no, stop.
Only change what the findings require; preserve the skill's meaning and runtime rewrites.

## Phase 5: Write and recheck

Keep the previous content of every changed file in the conversation. Write the approved changes,
then run `/skill-test static <name>` again and record the new counts from that run. Show:

```text
Static review: before [N] failures, [M] warnings, [K] not assessed → after [N'] failures, [M'] warnings, [K'] not assessed
```

## Phase 6: Verdict and restore

- If the static review improved and no new runtime-fit failure appeared, report "Review improved.
  Changes kept." Summarize what changed.
- Otherwise report "Static review did not improve." Show what changed and ask: "May I restore
  `.dsh/skills/<name>/SKILL.md` (and the listed reference files) to their previous content?" If
  yes, write back the content recorded in Phase 5. Never use `git checkout`: it would discard edits
  made before this run that were not committed.

Finish by naming the next step: run the skill on a real request to check behavior, or use
`/skill-test static <name>` for a fresh report.
