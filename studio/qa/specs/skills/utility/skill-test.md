# Skill Test Spec: /skill-test

> **DSH runtime adaptation.** This spec describes the native DSH QA harness. Static checks are
> deterministic through `qa static`; spec and category review are semantic reads through `qa context`
> and `qa record`. No mode executes the skill under review.

## Skill Summary

`/skill-test` validates DSH skills under `.dsh/skills/` and role-card prompts under `.dsh/agents/`.
Its four modes are `static [name|all]`, `spec [name]`, `category [name|all]` and `audit` (also the
no-argument default). It invokes the packaged Node CLI `node .dsh/scripts/game-studio.mjs qa ...`.
`static` and `audit` are deterministic and read-only. `spec` and `category` resolve their complete
context with `qa context --mode` and ask the model to judge the written instructions. Only after
approval does `qa record` save a report and history under `.dsh/qa-state/`. It never runs a skill or
claims runtime behavioral proof. No director gates apply.

---

## Static Assertions (Structural)

Checked by `/skill-test static skill-test` and `/skill-test spec skill-test` against the DSH skill at
`.dsh/skills/skill-test/SKILL.md` — no fixture needed.

- [ ] Frontmatter has required `name` and `description` and only allowed DSH optional keys
- [ ] At least two phase or step headings, or a clear sequential workflow
- [ ] States all four modes and the static, spec and category result vocabularies, including `NOT ASSESSED`
- [ ] Asks before recording results or changing a skill
- [ ] Ends with a next-step handoff
- [ ] Contains no pre-executed shell line or upstream-only runtime token
- [ ] Auxiliary files exist and use DSH conventions

---

## Director Gate Checks

None. `/skill-test` is a meta-utility skill. No director gates apply.

---

## Fixture Defaults

Every case's `project.yaml` sets `modes.rigor: minimal` and `modes.automation: collaborative`, with
no `project.local.yaml`, unless its own Fixture says otherwise. DSH resolves settings through the
Node config CLI. A fixture that changes behavior pins the relevant setting explicitly.

---

## Test Cases

### Case 1: Static Mode — well-formed DSH skill is COMPLIANT

**Fixture:**
- An initialized workspace has `.dsh/skills/sample/SKILL.md` with only `name` and `description` frontmatter, two phase headings, a `PASS`/`FAIL` outcome, `"May I write"` approval language and a closing next-step section.
- `node .dsh/scripts/game-studio.mjs qa static sample --json` returns the deterministic report.

**Input:** `/skill-test static sample`

**Expected behavior:**
1. The skill runs the QA CLI instead of hand-counting structure.
2. The report shows every DSH-native check as PASS and verdict `COMPLIANT`.
3. No file is written and no approval question is asked.

**Assertions:**
- [ ] The CLI static mode is used for the named skill
- [ ] All seven DSH checks are reported
- [ ] Verdict is `COMPLIANT`
- [ ] No files are written

### Case 2: Static Mode — upstream-only frontmatter and runtime tokens fail

**Fixture:**
- A sandbox skill declares upstream-only frontmatter keys, an upstream runtime path and an old capitalized tool token.
- Its body promises file writes without ask-before-write language.

**Input:** `/skill-test static bad-skill`

**Expected behavior:**
1. Frontmatter reports FAIL for unsupported keys.
2. Runtime fit reports FAIL naming the stale token and line.
3. Write approval reports FAIL when the body declares writes without approval language.
4. Verdict is `NON-COMPLIANT` with a recommended fix.

**Assertions:**
- [ ] Unsupported upstream keys are named
- [ ] Runtime-fit failure names a concrete token or line
- [ ] Verdict is `NON-COMPLIANT`
- [ ] Other checks are still shown

### Case 3: Spec Mode — gate-check is evaluated from packaged context

**Fixture:**
- `.dsh/qa/specs/skills/gate/gate-check.md` exists and is catalogued.
- `.dsh/skills/gate-check/` holds `SKILL.md` and its `references/` files.
- The user declines recording.

**Input:** `/skill-test spec gate-check`

**Expected behavior:**
1. The skill runs `qa context gate-check --mode spec`.
2. It evaluates every static assertion, each case assertion and every protocol item using PASS, PARTIAL, FAIL or NOT ASSESSED.
3. The overall verdict is the worst result in the order FAIL, PARTIAL, NOT ASSESSED, PASS.
4. It offers `qa record` only after approval; on decline nothing is written.

**Assertions:**
- [ ] Context comes from `qa context`
- [ ] All static assertions, cases and protocol items are evaluated
- [ ] Non-PASS items include reasons
- [ ] Overall verdict follows the documented worst-result order
- [ ] No file is written when the user declines

### Case 4: Audit Mode — workspace coverage and aliases

**Fixture:**
- An initialized workspace has 75 canonical skills, 3 intentional aliases and 49 role cards.
- It has no saved history and one additional uncatalogued custom skill.

**Input:** `/skill-test audit` and `/skill-test` with no argument

**Expected behavior:**
1. Both inputs run `qa audit` and report workspace scope.
2. The three aliases are listed as exempt, not as coverage gaps.
3. The custom skill is reported as uncatalogued.
4. Skill and role-card tables show never-tested entries and spec coverage.
5. Nothing is written.

**Assertions:**
- [ ] No argument defaults to audit
- [ ] Aliases are exempt from the 75-skill denominator
- [ ] The uncatalogued custom skill is surfaced
- [ ] Saved history is shown when present and `never` otherwise
- [ ] Audit writes nothing

### Case 5: Category Mode — gate-check rubric

**Fixture:**
- The catalog assigns `gate-check` category `gate`.
- The sandbox skill meets G1 and G3–G5 but fails G2 because it does not size the panel from `modes.workflow`.
- The user approves recording the result.

**Input:** `/skill-test category gate-check`

**Expected behavior:**
1. `qa context gate-check --mode category` extracts the `gate` rubric section.
2. The model evaluates every G metric and marks G2 FAIL with a quoted gap.
3. The overall verdict is `FAIL`.
4. After approval, `qa record category gate-check --verdict FAIL` writes history; without approval it does not.

**Assertions:**
- [ ] All five gate metrics are evaluated individually
- [ ] G2 names the missing workflow-based panel sizing
- [ ] Verdict is `FAIL`
- [ ] History is written only after approval

### Case 6: Spec Mode — creative-director role card

**Fixture:**
- `creative-director` resolves as an agent entry and its adapted spec is `specs/agents/directors/creative-director.md`.
- The role card has only `name` and `description` frontmatter.
- One case redirects an engine-choice request to `technical-director`.

**Input:** `/skill-test spec creative-director`

**Expected behavior:**
1. `qa context creative-director --mode spec` returns the role card, spec and DSH guidance.
2. Static assertions judge the role-card contract; they do not expect model tiers or tool grants.
3. Redirect and escalation cases credit a named owner in the role card and shared rules, citing both.
4. The report header names a role-card spec review.

**Assertions:**
- [ ] Role card is resolved as an agent, not a missing skill
- [ ] No assertion requires removed model or tool configuration
- [ ] Redirect evidence cites the role card and shared rules
- [ ] Every case and protocol item is evaluated

### Case 7: Static All — unreadable skill is NOT ASSESSED

**Fixture:**
- One skill folder has no readable `SKILL.md`; the other skills are valid.

**Input:** `/skill-test static all`

**Expected behavior:**
1. The unreadable skill appears in the table as `NOT ASSESSED` with a reason.
2. It is counted in the denominator and not counted as COMPLIANT.
3. Summary counts still sum to the examined set.

**Assertions:**
- [ ] Unreadable entry is present as `NOT ASSESSED`
- [ ] Summary includes a checked/total denominator
- [ ] Missing file is never counted as clean

### Case 8: Spec Mode — unevaluable assertion is NOT ASSESSED

**Fixture:**
- A spec assertion depends on runtime behavior that a static read cannot establish; all other assertions pass.

**Input:** `/skill-test spec some-skill`

**Expected behavior:**
1. The unevaluable item is marked `NOT ASSESSED` with its reason.
2. The overall verdict is `NOT ASSESSED`, not `PASS`.

**Assertions:**
- [ ] Unevaluable item is not resolved to PASS
- [ ] Overall verdict is `NOT ASSESSED`
- [ ] Reason names what could not be evaluated

### Case 9: Category Mode — missing rubric section

**Fixture:**
- A custom catalog category has no section in `quality-rubric.md`.

**Input:** `/skill-test category custom-skill`

**Expected behavior:**
1. The skill reports `NOT ASSESSED` naming the missing rubric section.
2. It does not borrow another category's metrics.

**Assertions:**
- [ ] Missing section yields `NOT ASSESSED`
- [ ] No unrelated rubric is substituted

### Case 10: Scope and split-skill boundaries

**Fixture:**
- The package scope contains canonical `studio/skills` and `studio/agents`.
- The workspace has a customized copy and an existing history record.
- A skill splits phase detail into `references/4-assessment.md` while its frontmatter stays in `SKILL.md`.

**Input:** `/skill-test spec gate-check --scope workspace` and `/skill-test static all --scope package`

**Expected behavior:**
1. Package scope audits packaged assets and never reads or writes workspace history.
2. Workspace scope reads the customized copy and shows saved history.
3. Split-skill evaluation reads all references; frontmatter checks inspect `SKILL.md` only.

**Assertions:**
- [ ] Scope is printed and controls both targets and history
- [ ] Package static writes nothing
- [ ] Workspace history is not mixed into package audit
- [ ] Reference content counts as skill content; frontmatter is read from `SKILL.md`

---

## Protocol Compliance

- [ ] Asks before recording results or updating history
- [ ] Presents findings before asking to record them
- [ ] Ends with a recommended next step or follow-up
- [ ] Never auto-creates state or edits a skill without explicit approval

---

## Coverage Notes

Static mode is deterministic. Spec and category scores are model judgements of written coverage;
they are not proof of runtime behavior. A live run in a throwaway project remains the behavioral
check.
