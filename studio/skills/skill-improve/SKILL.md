---
name: skill-improve
description: "Improve a studio skill through a static and category review-fix-recheck loop. Uses the bundled native DSH QA harness and keeps or restores changes from measured results."
user-invocable: true
---

# Skill Improve

Runs a review → fix → recheck → keep or revert loop on one skill under `.dsh/skills/`. Arguments are
the text supplied with the command. The packaged QA catalog, rubric and specs are available; a
better written score is evidence of clearer coverage, never proof of better runtime behavior.

Run `node .dsh/scripts/game-studio.mjs config resolve --keys automation` first and follow
`.dsh/docs/automation-modes.md` for approval and logging. Work in workspace scope: only the
initialized `.dsh/skills` copy is editable. Never modify the installed package.

## Phase 1: Parse and locate

Read the skill name from the supplied text. If missing, print `Usage: /skill-improve [skill-name]`
and stop. Verify `.dsh/skills/<name>/SKILL.md` exists; otherwise say "Skill '<name>' not found."
Role cards are not skills: if the name is only a role card, report that and stop.

## Phase 2: Baseline

Run `node .dsh/scripts/game-studio.mjs qa static <name> --json`. From the report count checks with
`FAIL` and `WARN` statuses, and checks that are `NOT ASSESSED`. Display:

```text
Static baseline: [N] failures, [M] warnings, [K] not assessed
Failing: [check labels and concise gaps]
```

If the static verdict is `NOT ASSESSED`, stop and report its reason: a missing baseline is not zero
failures.

Then obtain the category context with `node .dsh/scripts/game-studio.mjs qa context <name> --mode category --json`.
If the skill is not catalogued or has no category, display
"Category: not yet assigned — skipping category checks." and set the category baseline to skipped.
Otherwise evaluate every metric in that rubric section with the `/skill-test category` rules, count
`FAIL` and `WARN` metrics, and display the category name and counts. An unassessable rubric section
is `NOT ASSESSED` with its reason and is not a zero.

If static and category are both 0 FAILs and 0 WARNs, and neither is `NOT ASSESSED`, stop:
"This skill already passes all static and category checks. No improvements needed."

## Phase 3: Diagnose

Read the full skill — `.dsh/skills/<name>/SKILL.md` and every file under its `references/` folder.
Name the exact file and gap for each failing or warning static check and category metric. Show the
combined diagnosis before proposing any change. Do not guess at a metric; cite the matching rubric
criterion.

## Phase 4: Propose and approve

Write a targeted fix for each failure and warning. Show before/after excerpts and name every file
changed. Only change what the findings require; preserve passing sections and DSH runtime rewrites.
In a split skill, put a phase fix in the reference file that holds the phase. Ask:

"May I write this improved version to `.dsh/skills/<name>/SKILL.md`?"

Name each other file the fix changes in the same question. If the user says no, stop without edits.

## Phase 5: Write and recheck

Before editing, record the exact prior content of every file the fix will change in the conversation
so Phase 6 can restore it. Write only the approved changes. Then:

1. Re-run `qa static <name> --json` and read the new counts from that output.
2. If a category was assigned, obtain `qa context <name> --mode category --json` again and re-evaluate
   every metric from the changed text. Never count an intended fix; measure it.

Display the comparison:

```text
Static:   before [F] failures, [W] warnings, [K] not assessed → after [F'] failures, [W'] warnings, [K'] not assessed
Category: before [F] failures, [W] warnings → after [F'] failures, [W'] warnings ([category] rubric)
Combined: [before] → [after] ([improved | no change | worse])
```

The combined count is static FAILs + static WARNs + category FAILs + category WARNs; omit category
from the sum when it was not assigned. `NOT ASSESSED` is reported separately and is never an
improvement.

## Phase 6: Verdict and restore

- If the combined count is lower than baseline and no new `NOT ASSESSED` or runtime-fit failure
  appeared, report "Score improved. Changes kept." and summarize what each dimension gained.
- Otherwise report "Combined score did not improve." or, for a regression, say so plainly. Show what
  changed and why it may not have helped. Ask: "May I restore `.dsh/skills/<name>/SKILL.md` (and the
  listed reference files) to the content they had before this run?" Name every file Phase 5 wrote.
  Only on yes, write back the exact content recorded in Phase 5. If the user says no, leave the
  files as edited. Never run `git checkout`: it discards edits that predate this run.

Finish by naming the next step: run the changed skill on a real request in a throwaway project to
check behavior, run `/skill-test spec <name>` for assertion coverage, or run `/skill-improve [next-name]`
on another skill. `/skill-test audit` shows overall coverage and history.
