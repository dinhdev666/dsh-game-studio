---
name: skill-test
description: "Review a studio skill for structural quality and DSH fit. Use when asked to lint, audit or evaluate a skill file. Spec and rubric fixtures from upstream are not bundled."
user-invocable: true
---

# Skill Test

Reviews skills under `.dsh/skills/<name>/SKILL.md` and role cards under `.dsh/agents/<name>.md` as
text. It does not run a skill and does not prove runtime behavior. Arguments are the text supplied
with the command.

> **Upstream test harness not bundled.** Upstream v1.3.0 included a `studio-tests/` catalog, test
> specs and quality rubrics used by spec/category/audit modes. The DSH runtime pack does not ship
> that harness. This skill therefore performs a structural and DSH-fit review only; it does not
> claim spec coverage, category scores or last-tested dates.

## Phase 1: Parse arguments

- `static [skill-name]` or `static all`: review the named skill, or all skills under `.dsh/skills/`.
- `static agent [name]`: review one role card under `.dsh/agents/`.
- `spec ...`, `category ...`, `audit`: say in one line that the upstream spec/rubric/catalog
  harness is not bundled, then offer `static` as the available check.
- No argument or an unrecognized argument: show this usage and stop.

Resolve a name to `.dsh/skills/<name>/SKILL.md` or `.dsh/agents/<name>.md`. If neither exists,
report that it is neither a skill nor a role card and stop.

## Phase 2: Static review

Read the skill's `SKILL.md` and every auxiliary file in its folder. For a role card read its file.

### Skill checks

Report each as PASS, WARN, FAIL or NOT ASSESSED with the reason.

1. **Frontmatter.** `name` and `description` are present; `name` matches the folder; optional fields
   are limited to `whenToUse`, `user-invocable`, `disable-model-invocation` and `metadata`. An
   upstream-only key such as `argument-hint`, `allowed-tools` or `model` is a FAIL.
2. **Structure.** At least two phase or step headings, or a clear sequential workflow.
3. **Outcome.** The skill states its verdict, report shape or output clearly, or says it produces an
   artifact rather than a judgement.
4. **Ask before writing.** If the skill writes or edits project files, it asks the user first or
   names the collaboration-protocol exception it relies on.
5. **Handoff.** The skill ends with a next step, a follow-up, or an explicit stop.
6. **Runtime fit.** No pre-executed `!`...`` lines remain: commands are fenced and introduced as
   instructions to run. No legacy argument placeholder, subagent-type selector, upstream runtime
   path or shell config-helper name remains. Tool names are DSH names; `ask_user_question` is not
   promised inside subagents.
7. **Auxiliary files.** References named by the skill exist and use the same runtime rewrites.

### Role-card checks

1. `name` and `description` frontmatter only; no upstream tool, model or turn grants.
2. The card states a clear role, responsibilities and boundaries.
3. Delegation, if any, uses role cards and `subagent`, not upstream subagent types.
4. Any question the card needs is returned to the caller because `ask_user_question` is unavailable
   inside a subagent.
5. No stale runtime paths or tool names.

## Phase 3: Report

```text
=== Skill Static Review: /[name] ===
Frontmatter: PASS | WARN | FAIL | NOT ASSESSED
Structure: ...
Outcome: ...
Write approval: ...
Handoff: ...
Runtime fit: ...
Auxiliary files: ...
Verdict: COMPLIANT | WARNINGS | NON-COMPLIANT | NOT ASSESSED
```

Use `NOT ASSESSED` when a file could not be read or a check could not be applied; never count it as
a pass. At least one FAIL gives `NON-COMPLIANT`; warnings only give `WARNINGS`; all pass gives
`COMPLIANT`. List each finding with its file and line where possible.

## Phase 4: Limits and next step

Say that this review reads text and cannot prove behavior. To test behavior, run the skill on a
real request in a throwaway project and compare the result. For an improvement loop, use
`/skill-improve [name]`.
