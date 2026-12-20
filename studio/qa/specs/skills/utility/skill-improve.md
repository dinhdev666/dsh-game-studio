# Skill Test Spec: /skill-improve

> **DSH runtime adaptation.** This spec uses the native deterministic `qa static` report plus the
> bundled DSH rubric for category scoring. The loop edits only workspace skills after approval and
> never runs git checkout to restore.

## Skill Summary

`/skill-improve [skill-name]` runs one review, fix, recheck and keep-or-revert cycle on a skill under
`.dsh/skills/`. It records a deterministic static baseline with
`node .dsh/scripts/game-studio.mjs qa static <name> --json` and a category baseline by evaluating
the section returned by `qa context <name> --mode category` when the skill has a catalog category.
Clean baselines stop with no edits. Otherwise it diagnoses exact gaps, proposes targeted before/after
changes, asks before writing, keeps the prior text in the conversation, re-runs both dimensions and
compares static FAILs + WARNs + category FAILs + WARNs. A re-test that is NOT ASSESSED is never an
improvement. On no improvement it asks before restoring the recorded copy; it never runs
`git checkout`. No director gates apply.

---

## Static Assertions (Structural)

Checked by `/skill-test static skill-improve` and `/skill-test spec skill-improve` against the DSH
skill at `.dsh/skills/skill-improve/SKILL.md` — no fixture needed.

- [ ] Frontmatter has required `name` and `description` and only allowed DSH optional keys
- [ ] At least two phase or step headings, or a clear sequential workflow
- [ ] Names both outcomes: improved and kept, or did not improve with an offered restore
- [ ] Asks before writing a fix and before restoring files
- [ ] Ends with a next-step handoff
- [ ] Contains no pre-executed shell line or upstream-only runtime token
- [ ] Auxiliary files exist and use DSH conventions

---

## Director Gate Checks

None. `/skill-improve` is a meta-utility skill. No director gates apply.

---

## Fixture Defaults

Every case's `project.yaml` sets `modes.rigor: minimal` and `modes.automation: collaborative`, with
no `project.local.yaml`, unless its own Fixture says otherwise.

---

## Test Cases

### Case 1: Happy Path — static and category findings fixed, changes kept

**Fixture:**
- A workspace skill has a static baseline of one FAIL (write approval) and one WARN (handoff).
- Its catalog category is `utility`; the category baseline is one FAIL on U1 and no warnings.
- The user approves the edit; the re-test is clean in both dimensions.

**Input:** `/skill-improve some-skill`

**Expected behavior:**
1. The static baseline is read from `qa static some-skill --json` and displayed before any edit.
2. The category baseline is read from the rubric context and displayed.
3. The diagnosis names the exact files and gaps; only those are changed.
4. The write question names every file changed.
5. After writing, both dimensions are re-run and the combined count drops from 3 to 0.
6. The skill reports "Score improved. Changes kept."

**Assertions:**
- [ ] Both baselines are displayed before diagnosis or edits
- [ ] Only failing or warning checks are targeted
- [ ] Approval is requested before any write
- [ ] Both dimensions are re-run and measured, not inferred
- [ ] Outcome is `Score improved. Changes kept.`

### Case 2: Fix Causes Regression — revert offered, runs only on yes

**Fixture:**
- Baseline is zero static FAILs and one static WARN.
- The approved edit removes outcome and approval language, producing two static FAILs on re-test.
- The user then answers yes to restore.

**Input:** `/skill-improve some-skill`

**Expected behavior:**
1. The re-test uses the new `qa static` result and shows the higher combined count.
2. The skill reports that the combined score did not improve.
3. It asks before restoring each file written in the run.
4. On yes, it writes the exact text recorded before the edit; it does not run git checkout.

**Assertions:**
- [ ] After counts come from the re-run
- [ ] Worse count takes the did-not-improve branch
- [ ] Restore is offered and requires a yes
- [ ] Restore uses the recorded pre-run content, never git checkout

### Case 3: Gate Skill — combined static and category baseline

**Fixture:**
- A sandbox `gate-check` has three planted defects: one static structural failure and two `gate` rubric failures (G2 panel width and G4 solo mode).
- One defect is in `SKILL.md` and two are in `references/4-assessment.md`.
- The user approves both files; the re-test is clean.

**Input:** `/skill-improve gate-check`

**Expected behavior:**
1. Static and `gate` category baselines are recorded.
2. Diagnosis names each check and metric with its exact gap.
3. The proposed fix lands in the file containing the defective text.
4. The approval question names both files.
5. Both dimensions are re-run and the combined count falls from 3 to 0.

**Assertions:**
- [ ] Combined count includes FAILs and WARNs from both dimensions
- [ ] All three findings are addressed
- [ ] Each edit is placed in the correct file
- [ ] The approval question names every changed file
- [ ] Both tests are re-run

### Case 4: Skill Already Clean — no improvements needed

**Fixture:**
- Static returns `COMPLIANT` with zero FAIL and zero WARN rows.
- The `utility` rubric has U1 and U2 both passing.

**Input:** `/skill-improve some-skill`

**Expected behavior:**
1. The category baseline is checked before stopping; a clean static result alone is insufficient.
2. With both dimensions clean, the skill reports "This skill already passes all static and category checks. No improvements needed."
3. No diagnosis, edit or approval question is produced.

**Assertions:**
- [ ] Category is checked before stopping
- [ ] No changes are proposed
- [ ] No files are written

### Case 5: Meta Utility — no director gates

**Fixture:**
- A skill has at least one static finding and the user approves the fix.

**Input:** `/skill-improve some-skill`

**Expected behavior:**
1. The loop runs without delegating to any director role.
2. No gate IDs or gate-skip messages appear.

**Assertions:**
- [ ] No director gate is invoked
- [ ] No gate skip message is emitted
- [ ] The run ends with a keep-or-restore outcome

### Case 6: Equal Score — no improvement is not kept as one

**Fixture:**
- Baseline has one static WARN.
- The edit fixes that WARN but introduces a different WARN, so the combined count is unchanged.
- The user declines restore.

**Input:** `/skill-improve some-skill`

**Expected behavior:**
1. The comparison reports no improvement.
2. Restore is offered; when declined, the edited file remains.
3. The skill never claims the score improved.

**Assertions:**
- [ ] Equal count takes the did-not-improve branch
- [ ] Restore is offered but not automatic
- [ ] Declining restore leaves the edit in place

### Case 7: Split Skill Regression — every file named, recorded and restored

**Fixture:**
- A defect spans `SKILL.md` and two reference files.
- The first approved fix makes the combined score worse.
- The user approves restore of all three files.

**Input:** `/skill-improve some-skill`

**Expected behavior:**
1. Before editing, exact contents of all three files are recorded.
2. The write approval names all three files.
3. Re-test shows no improvement.
4. Restore asks for all three files and, on yes, restores each recorded text.

**Assertions:**
- [ ] All changed files are recorded before writing
- [ ] Approval and restore questions name every file
- [ ] Re-test runs before the keep/restore decision
- [ ] Restore writes only after explicit approval and does not use git checkout

---

## Protocol Compliance

- [ ] Asks before editing any skill or reference file
- [ ] Shows diagnosis and proposed changes before approval
- [ ] Never auto-restores without a yes
- [ ] Uses recorded text, never git checkout
- [ ] Ends with a behavioral verification or next-step recommendation

---

## Coverage Notes

The loop improves written static and category coverage. It does not prove runtime behavior; run the
changed skill on a real request in a throwaway project after keeping a change.
