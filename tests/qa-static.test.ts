import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  resolveQaEnvironment, runQaCli, runQaStatic, type QaCliOptions, type QaStaticReport,
} from '../src/qa/index.js'

const REPO = resolve(import.meta.dirname, '..')
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function packageFixture(): string {
  const root = temp('dsh-qa-static-pkg-')
  cpSync(join(REPO, 'studio/qa'), join(root, 'studio/qa'), { recursive: true })
  mkdirSync(join(root, 'studio/skills'), { recursive: true })
  mkdirSync(join(root, 'studio/agents'), { recursive: true })
  return root
}

function writeSkill(root: string, name: string, content: string): void {
  mkdirSync(join(root, 'studio/skills', name), { recursive: true })
  writeFileSync(join(root, 'studio/skills', name, 'SKILL.md'), content)
}

function writeAgent(root: string, name: string, content: string): void {
  mkdirSync(join(root, 'studio/agents'), { recursive: true })
  writeFileSync(join(root, 'studio/agents', `${name}.md`), content)
}

const VALID_SKILL = `---
name: sample-skill
description: "Review a sample artifact and report findings."
user-invocable: true
---

# Sample Skill

## Phase 1: Read

Read the supplied material and inspect the evidence.

## Phase 2: Report

Present findings and a clear PASS or FAIL verdict. Ask "May I write this report?" before creating a file.

## Next Steps

Run /next-step to continue.
`

const BAD_SKILL = `---
name: bad-skill
description: "Review and assess a sample."
argument-hint: "[name]"
allowed-tools: Read, Write, Bash
---

# Bad Skill

Use the \`.claude/skills/old\` path and the \`Write\` tool to write the report.
`

const WARN_SKILL = `---
name: artifact-skill
description: "Build a template for team notes."
---

# Artifact Skill

## Phase 1: Gather

Collect the notes.

## Phase 2: Draft

Produce the template as an artifact. Stop here.
`

const VALID_AGENT = `---
name: sample-role
description: "Owns release records and operational reports."
---

# Sample Role

You own release records and must not write game code. Return any question to the caller.
Delegate to named role cards when the caller provides delegation tools.
`

const BAD_AGENT = `---
name: bad-role
description: "Owns generic work."
model: sonnet
tools: Read, Write
---

# Bad Role

Call \`ask_user_question\` to ask the user before proceeding.
`

function invoke(argv: readonly string[], options: QaCliOptions): { code: number; out: string; err: string } {
  let out = ''
  let err = ''
  const code = runQaCli(argv, { ...options, stdout: (text) => { out += text }, stderr: (text) => { err += text } })
  return { code, out, err }
}

describe('native QA static mode', () => {
  it('passes a well-formed DSH skill with seven checks and no writes', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'sample-skill', VALID_SKILL)
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'sample-skill')
    assert.equal(report.skills.length, 1)
    const skill = report.skills[0]
    assert.equal(skill?.verdict, 'COMPLIANT')
    assert.deepEqual(skill?.checks.map((item) => item.id), ['frontmatter', 'structure', 'outcome', 'approval', 'handoff', 'runtime', 'auxiliary'])
    assert.deepEqual(report.summary, { compliant: 1, warnings: 0, nonCompliant: 0, notAssessed: 0 })
    assert.equal(report.checked, 1)
  })

  it('fails upstream-only frontmatter, stale runtime tokens and unapproved writes', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'bad-skill', BAD_SKILL)
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'bad-skill')
    const skill = report.skills[0]
    assert.equal(skill?.verdict, 'NON-COMPLIANT')
    const byId = new Map(skill?.checks.map((item) => [item.id, item]))
    assert.equal(byId.get('frontmatter')?.status, 'FAIL')
    assert.match(byId.get('frontmatter')?.detail ?? '', /argument-hint|allowed-tools/u)
    assert.equal(byId.get('structure')?.status, 'FAIL')
    assert.equal(byId.get('outcome')?.status, 'FAIL')
    assert.equal(byId.get('approval')?.status, 'FAIL')
    assert.equal(byId.get('runtime')?.status, 'FAIL')
    assert.match(byId.get('runtime')?.detail ?? '', /upstream \.claude path|upstream capitalized tool name/u)
  })

  it('warns rather than invents a verdict for an artifact skill', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'artifact-skill', WARN_SKILL)
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'artifact-skill')
    const skill = report.skills[0]
    assert.equal(skill?.verdict, 'WARNINGS')
    assert.equal(skill?.checks.find((item) => item.id === 'outcome')?.status, 'WARN')
  })

  it('reads references as one skill and fails a named missing reference', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'sample-skill', `${VALID_SKILL}\nRead \`references/guide.md\` for the rubric.\n`)
    mkdirSync(join(pkg, 'studio/skills/sample-skill/references'), { recursive: true })
    writeFileSync(join(pkg, 'studio/skills/sample-skill/references/guide.md'), '# Guide\n\nUse DSH tools only.\n')
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    let skill = runQaStatic(env, 'sample-skill').skills[0]
    assert.equal(skill?.verdict, 'COMPLIANT')
    assert.match(skill?.checks.find((item) => item.id === 'auxiliary')?.detail ?? '', /1 auxiliary file/u)
    writeFileSync(join(pkg, 'studio/skills/sample-skill/SKILL.md'), `${VALID_SKILL}\nRead \`references/missing.md\`.\n`)
    skill = runQaStatic(env, 'sample-skill').skills[0]
    assert.equal(skill?.verdict, 'NON-COMPLIANT')
    assert.match(skill?.checks.find((item) => item.id === 'auxiliary')?.detail ?? '', /references\/missing\.md/u)
  })

  it('keeps broken skill folders in the static all denominator as NOT ASSESSED', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'sample-skill', VALID_SKILL)
    mkdirSync(join(pkg, 'studio/skills/broken-skill'), { recursive: true })
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'all')
    assert.equal(report.skills.length, 2)
    assert.equal(report.checked, 1)
    assert.equal(report.total, 2)
    assert.equal(report.summary.notAssessed, 1)
    assert.equal(report.skills.find((item) => item.name === 'broken-skill')?.verdict, 'NOT ASSESSED')
  })

  it('exempts intentional redirect aliases from static all scoring', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'sample-skill', VALID_SKILL)
    writeSkill(pkg, 'help', '---\nname: help\ndescription: "Old name of /next-step."\n---\n\n# /help\n\nRun /next-step.\n')
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'all')
    assert.deepEqual(report.skills.map((item) => item.name), ['sample-skill'])
  })

  it('reports role-card checks as observations without a verdict', () => {
    const pkg = packageFixture()
    writeAgent(pkg, 'sample-role', VALID_AGENT)
    writeAgent(pkg, 'bad-role', BAD_AGENT)
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const good = runQaStatic(env, 'agent:sample-role').agents[0]
    assert.equal(good?.verdict, null)
    assert.ok(good?.checks.every((item) => item.status === 'PASS'))
    const bad = runQaStatic(env, 'agent:bad-role').agents[0]
    assert.equal(bad?.verdict, null)
    assert.equal(bad?.checks.find((item) => item.id === 'frontmatter')?.status, 'FAIL')
    assert.equal(bad?.checks.find((item) => item.id === 'questions')?.status, 'WARN')
  })

  it('routes qa static through JSON CLI and returns usage errors as exit code 2', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'sample-skill', VALID_SKILL)
    writeAgent(pkg, 'sample-role', VALID_AGENT)
    const options: QaCliOptions = { packageRoot: pkg, cwd: pkg }
    const single = invoke(['qa', 'static', 'sample-skill', '--scope', 'package', '--json'], options)
    assert.equal(single.code, 0)
    const report = JSON.parse(single.out) as QaStaticReport
    assert.equal(report.scope, 'package')
    assert.equal(report.skills[0]?.verdict, 'COMPLIANT')
    const agent = invoke(['static', 'agent', 'sample-role', '--scope', 'package', '--json'], options)
    assert.equal(agent.code, 0)
    assert.equal((JSON.parse(agent.out) as QaStaticReport).agents[0]?.verdict, null)
    const human = invoke(['static', 'sample-skill', '--scope', 'package'], options)
    assert.match(human.out, /Skill Static Review: \/sample-skill/u)
    assert.match(human.out, /Verdict: COMPLIANT/u)
    const badOption = invoke(['static', 'sample-skill', '--bogus'], options)
    assert.equal(badOption.code, 2)
    assert.match(badOption.err, /unknown option --bogus/u)
    assert.equal(invoke(['static', 'sample-skill', 'extra'], options).code, 2)
    assert.equal(invoke(['unknown-command'], options).code, 2)
    assert.equal(invoke(['--help'], options).code, 0)
  })
})
