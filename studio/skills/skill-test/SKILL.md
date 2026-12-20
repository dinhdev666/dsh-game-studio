---
name: skill-test
description: "Review a studio skill or role card for DSH fit and behavioral coverage. Runs deterministic static and audit checks, and evaluates the bundled spec and category rubric. Use when asked to lint, audit or evaluate a skill."
user-invocable: true
---

# Skill Test

Tests the skills and role cards of DSH Game Studio. The packaged harness lives at `.dsh/qa/`;
history lives at `.dsh/qa-state/`. Arguments are the text supplied with the command.

| Mode | Command | Signal |
|---|---|---|
| `static` | `/skill-test static [name|all]` | Deterministic Node checks — seven for a skill; observations only for a role card |
| `spec` | `/skill-test spec <name>` | Model reads the skill or role card against its bundled behavioral spec |
| `category` | `/skill-test category <name|all>` | Model reads the skill or role card against its category rubric |
| `audit` | `/skill-test audit` (also the no-argument default) | Deterministic coverage, spec presence and saved history |

Every mode reads text. None executes the skill under review, so a pass never proves runtime behavior.
The harness is a native Node CLI: do not use Bash, Python or awk helper scripts for QA.

## Phase 1: Parse arguments and scope

Use `node .dsh/scripts/game-studio.mjs qa ...` for every mode. Scope defaults to `workspace` in an
initialized project (`.dsh/skills`, `.dsh/agents`, `.dsh/qa`, history in `.dsh/qa-state`) and to the
read-only packaged `studio/` tree before initialization. If the user supplies `--scope workspace` or
`--scope package`, pass it through unchanged. Always state the scope printed by the CLI.

- `static [name]` / `static all` / `static agent [name]` → Phase 2.
- `spec <name>` → Phase 3.
- `category <name|all>` → Phase 4.
- `audit` or no argument → Phase 5.
- Anything else → print the usage table and stop.

Never infer a clean result from a missing asset, an unreadable file or a failed CLI call.

## Phase 2: Static review

Run:

```sh
node .dsh/scripts/game-studio.mjs qa static <name|all|agent name> --json
```

The CLI checks DSH frontmatter, phase structure, outcome vocabulary, ask-before-write language,
handoff, runtime fit and auxiliary files. It never writes. Report its checks verbatim with their
status and detail. Skill results are `COMPLIANT`, `WARNINGS`, `NON-COMPLIANT` or `NOT ASSESSED`;
role-card checks are observations with no verdict. An unreadable or unknown target is `NOT ASSESSED`
and stays in the denominator. If `static all` reports failures, recommend addressing
`NON-COMPLIANT` skills first.

## Phase 3: Spec review

Run `qa context <name> --mode spec --json` (or omit `--json` for a readable bundle). It resolves the
catalog entry and returns the target files, adapted spec, project guidance and allowed verdicts.
For a skill, read `SKILL.md` and every `references/` file as one skill. For a role card, read it as a
prompt for `subagent` / `subagent_fork` / workflow `agent()`: DSH cards have only `name` and
`description`, carry no model or tool grants, and cannot call `ask_user_question` inside a subagent.
Where a case says an agent asks the user, it returns the question to its caller. Project guidance is
`AGENTS.md` when present; DSH does not expand imports, so shared rules come from
`.dsh/docs/studio-rules.md`.

Evaluate every static assertion, every case assertion, and every protocol item independently:

- `PASS` — the written instructions clearly satisfy it.
- `PARTIAL` — they address it ambiguously or incompletely.
- `FAIL` — given the fixture, the instructions would not satisfy it.
- `NOT ASSESSED` — it cannot be evaluated: undefined fixture state, runtime-only behavior, or a
  missing referenced file. A silent skill is `FAIL` or `PARTIAL`, not `NOT ASSESSED`.

A case with no assertion list uses each expected-behavior bullet as an assertion. For a role card,
a gate-ID case also reads the named gate's instructions under `.dsh/docs/director-gates/`. A redirect
or escalation case passes when shared coordination rules cover it and the role card names the owner;
cite both. Use the spec's own Protocol Compliance list, adding the four approval/handoff floor checks
only when it omits them. Case verdict is the worst assertion result; Overall Verdict is the worst
across static assertions, cases and protocol, ordered **FAIL > PARTIAL > NOT ASSESSED > PASS**.

Report:

```text
=== Skill Spec Review: /[name] ===
Scope: [scope]
Spec: [resolved spec path]

Static Assertions:
  [PASS|PARTIAL|FAIL|NOT ASSESSED] [text]
    Reason: [required for every non-PASS result]

Case 1: [title]
  Assertions:
    [result] [text]
      Reason: [required for every non-PASS result]
  Case Verdict: [worst result]

Protocol Compliance:
  [result] [text]

Overall Verdict: [worst result]
```

For a role card use `=== Role Card Spec Review: [name] ===`. After presenting the report, ask:
"May I save this report and record the result in `.dsh/qa-state`?" If yes, write the report to
`.dsh/qa-state/results/skill-test-spec-<name>-<date>.md` with the file tool, then run:

```sh
node .dsh/scripts/game-studio.mjs qa record spec <name> --verdict <PASS|PARTIAL|FAIL|NOT ASSESSED> --report .dsh/qa-state/results/skill-test-spec-<name>-<date>.md
```

If the user declines, write nothing. Never record `PASS` in place of `NOT ASSESSED`.

## Phase 4: Category review

For one entry run `qa context <name> --mode category --json` and evaluate every metric in the
returned rubric section. For `all`, run `qa audit --json` to obtain the catalogued set and evaluate
each skill and role card separately; list uncatalogued live skills and role cards as `NOT ASSESSED`
by name rather than silently dropping them. `ux-review` uses the `review` metrics even though its
catalog category is `authoring`; the CLI resolves this automatically.

Each metric is `PASS`, `FAIL`, `WARN` or `NOT ASSESSED`. Quote the gap for every non-PASS. A missing
rubric section is `NOT ASSESSED`; never borrow another category's metrics. Category verdict order:
**FAIL > WARNINGS > NOT ASSESSED > PASS**. Report each metric, its status, a `Gap:` line when
needed, the overall `Verdict:` and a concrete `Fix:` for FAIL or WARNINGS. For a role card, judge the
card as a prompt and apply DSH rules: no model tiers or tool grants exist to score.

After presenting one entry's report, ask: "May I record this category result in `.dsh/qa-state`?"
Only on yes run `node .dsh/scripts/game-studio.mjs qa record category <name> --verdict <PASS|WARNINGS|FAIL|NOT ASSESSED>`.
For `all`, ask once and list every entry that would be recorded.

## Phase 5: Audit

Run `node .dsh/scripts/game-studio.mjs qa audit` (add `--json` when you need machine-readable
rows). Present the skill and role-card coverage tables, saved dates/results, and the change notes
for aliases, uncatalogued entries, missing targets and missing specs. The three intentional aliases
`changelog`, `help` and `settings` are exempt. The live tree, not the catalog, is the covered set.
Audit writes nothing and issues no verdict. If history cannot be read it reports no saved records;
say that history was unavailable rather than treating the entries as freshly passed.

## Phase 6: Limits and next step

Always state that spec and category results are judgements about written instructions, not runtime
proof. To test behavior, run the skill on a real request in a throwaway project and compare the
result. After static review recommend `/skill-test spec <name>` or `/skill-test category <name>`;
after audit start with critical/high priority gaps; for an improvement loop use
`/skill-improve [name]`. Use `qa validate` when the packaged harness itself needs an integrity check.
