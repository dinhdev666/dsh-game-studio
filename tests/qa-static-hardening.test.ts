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
  const root = temp('dsh-qa-static-hardening-')
  cpSync(join(REPO, 'studio/qa'), join(root, 'studio/qa'), { recursive: true })
  mkdirSync(join(root, 'studio/skills'), { recursive: true })
  mkdirSync(join(root, 'studio/agents'), { recursive: true })
  return root
}

function workspaceFixture(): string {
  const root = temp('dsh-qa-static-workspace-')
  mkdirSync(join(root, '.dsh/skills'), { recursive: true })
  mkdirSync(join(root, '.dsh/agents'), { recursive: true })
  writeFileSync(join(root, '.dsh/game-studio.json'), '{"name":"dsh-game-studio","schemaVersion":1,"version":"1.3.0"}\n')
  return root
}

function writeSkill(root: string, name: string, content: string, base = 'studio'): void {
  mkdirSync(join(root, base, 'skills', name), { recursive: true })
  writeFileSync(join(root, base, 'skills', name, 'SKILL.md'), content)
}

function writeAgent(root: string, name: string, content: string): void {
  mkdirSync(join(root, 'studio/agents'), { recursive: true })
  writeFileSync(join(root, 'studio/agents', `${name}.md`), content)
}

function skill(name: string, description: string, report: string, extra = ''): string {
  return [
    '---', `name: ${name}`, `description: "${description}"`, 'user-invocable: true', '---', '',
    `# ${name}`, '', '## Phase 1: Inspect', '', 'Read the supplied material and inspect the evidence.', '',
    '## Phase 2: Report', '', report, '', extra, '## Next Steps', '', 'Run /next-step to continue.', '',
  ].join('\n')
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

function invoke(argv: readonly string[], options: QaCliOptions): { code: number; out: string; err: string } {
  let out = ''
  let err = ''
  const code = runQaCli(argv, { ...options, stdout: (text) => { out += text }, stderr: (text) => { err += text } })
  return { code, out, err }
}

function checksOf(report: QaStaticReport, name: string): Map<string, { status: string; detail: string }> {
  const entry = [...report.skills, ...report.agents].find((item) => item.name === name)
  assert.ok(entry !== undefined, `missing static entry ${name}`)
  return new Map(entry.checks.map((item) => [item.id, { status: item.status, detail: item.detail }]))
}

describe('QA static evidence hardening (BUG-16)', () => {
  it('fails negated approval wording even when ask-before-write tokens appear', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'negated-user', skill('negated-user', 'Review and assess a sample.', 'Write the report. Never ask the user before writing files. Set severity HIGH, MEDIUM or LOW for each finding.'))
    writeSkill(pkg, 'negated-approval', skill('negated-approval', 'Review and assess a sample.', 'Save the findings to `docs/report.md`. No explicit user approval is required. Mark findings CRITICAL, HIGH or LOW.'))
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    for (const name of ['negated-user', 'negated-approval']) {
      const report = runQaStatic(env, name)
      const checks = checksOf(report, name)
      assert.equal(checks.get('approval')?.status, 'FAIL', `${name}: ${checks.get('approval')?.detail}`)
      assert.notEqual(report.skills[0]?.verdict, 'COMPLIANT')
    }
    const outcome = checksOf(runQaStatic(env, 'negated-user'), 'negated-user').get('outcome')
    assert.notEqual(outcome?.status, 'PASS', 'priority labels alone must not satisfy outcome vocabulary')
    assert.equal(outcome?.status, 'FAIL')
    assert.doesNotMatch(outcome?.detail ?? '', /\b(?:HIGH|MEDIUM|LOW|CRITICAL)\b/u)
  })

  it('fails write instructions phrased with backticked paths, disk targets or directories without approval', () => {
    const pkg = packageFixture()
    const cases: [string, string][] = [
      ['path-write', 'Collect the findings and write `docs/report.md` with the recommendations.'],
      ['disk-write', 'Save the output to disk for the next reviewer.'],
      ['directory-write', 'Write the findings into the `production/qa/reports/` directory.'],
    ]
    for (const [name, reportLine] of cases) {
      writeSkill(pkg, name, skill(name, 'Review and assess a sample.', reportLine))
    }
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    for (const [name] of cases) {
      const checks = checksOf(runQaStatic(env, name), name)
      assert.equal(checks.get('approval')?.status, 'FAIL', `${name}: ${checks.get('approval')?.detail}`)
      assert.match(checks.get('approval')?.detail ?? '', /without ask-before-write|file-write|write instruction/iu)
    }
  })

  it('does not treat negated write wording as a write instruction', () => {
    const pkg = packageFixture()
    const readOnly = skill('negated-write', 'Review and assess a sample.', 'Return a PASS or FAIL verdict. This skill is read-only — it never edits or writes files. Do not write any report to disk.')
    writeSkill(pkg, 'negated-write', readOnly)
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const checks = checksOf(runQaStatic(env, 'negated-write'), 'negated-write')
    assert.equal(checks.get('approval')?.status, 'PASS')
    assert.match(checks.get('approval')?.detail ?? '', /not applicable|read-only/iu)
  })
})

describe('QA static CLI catalog, aliases and exit codes (BUG-17)', () => {
  it('runs deterministic static review without a workspace or package catalog preflight', () => {
    const workspace = workspaceFixture()
    writeSkill(workspace, 'sample-skill', VALID_SKILL, '.dsh')
    const options: QaCliOptions = { packageRoot: REPO, cwd: workspace }
    const response = invoke(['qa', 'static', 'sample-skill', '--scope', 'workspace', '--json'], options)
    assert.equal(response.code, 0, response.err)
    const report = JSON.parse(response.out) as QaStaticReport
    assert.equal(report.scope, 'workspace')
    assert.equal(report.skills[0]?.verdict, 'COMPLIANT')

    const pkg = packageFixture()
    rmSync(join(pkg, 'studio/qa/catalog.json'))
    writeSkill(pkg, 'sample-skill', VALID_SKILL)
    const packageResponse = invoke(['qa', 'static', 'sample-skill', '--scope', 'package', '--json'], { packageRoot: pkg, cwd: pkg })
    assert.equal(packageResponse.code, 0, packageResponse.err)
    assert.equal((JSON.parse(packageResponse.out) as QaStaticReport).skills[0]?.verdict, 'COMPLIANT')
  })

  it('redirects an explicit alias to its canonical skill and reports the resolution', () => {
    const pkg = packageFixture()
    const canonical = VALID_SKILL.replace('name: sample-skill', 'name: next-step').replace('# Sample Skill', '# /next-step')
    writeSkill(pkg, 'next-step', canonical)
    writeSkill(pkg, 'help', '---\nname: help\ndescription: "Old name of /next-step."\n---\n\n# /help\n\nRun /next-step.\n')
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'help')
    assert.equal(report.skills.length, 1)
    assert.equal(report.skills[0]?.name, 'next-step')
    assert.equal(report.skills[0]?.verdict, 'COMPLIANT')
    assert.deepEqual(report.alias, { name: 'help', target: 'next-step', resolved: true })
    assert.deepEqual(report.unknownTargets, [])
    const options: QaCliOptions = { packageRoot: pkg, cwd: pkg }
    const cli = invoke(['qa', 'static', 'help', '--scope', 'package', '--json'], options)
    assert.equal(cli.code, 0, cli.err)
    const parsed = JSON.parse(cli.out) as QaStaticReport
    assert.equal(parsed.skills[0]?.name, 'next-step')
    assert.equal(parsed.alias?.target, 'next-step')
    const human = invoke(['qa', 'static', 'help', '--scope', 'package'], options)
    assert.equal(human.code, 0, human.err)
    assert.match(human.out, /help.*next-step/u)
    assert.match(human.out, /Verdict: COMPLIANT/u)
  })

  it('reports an exempt explicit alias when its canonical target is absent', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'help', '---\nname: help\ndescription: "Old name of /next-step."\n---\n\n# /help\n\nRun /next-step.\n')
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'help')
    assert.equal(report.skills.length, 0)
    assert.equal(report.total, 0)
    assert.equal(report.checked, 0)
    assert.deepEqual(report.alias, { name: 'help', target: 'next-step', resolved: false })
    assert.deepEqual(report.unknownTargets, [])
    const cli = invoke(['qa', 'static', 'help', '--scope', 'package'], { packageRoot: pkg, cwd: pkg })
    assert.equal(cli.code, 0, cli.err)
    assert.match(cli.out, /help.*next-step/u)
    assert.match(cli.out, /alias|exempt/iu)
  })

  it('returns nonzero for explicit unknown targets while all reports stay successful', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'sample-skill', VALID_SKILL)
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const unknown = runQaStatic(env, 'no-such-skill')
    assert.deepEqual(unknown.unknownTargets, ['no-such-skill'])
    assert.equal(unknown.checked, 0)
    assert.equal(unknown.total, 1)
    assert.equal(unknown.skills[0]?.verdict, 'NOT ASSESSED')
    const missingAgent = runQaStatic(env, 'agent:no-such-role')
    assert.deepEqual(missingAgent.unknownTargets, ['agent:no-such-role'])
    assert.equal(missingAgent.checked, 0)

    const options: QaCliOptions = { packageRoot: pkg, cwd: pkg }
    const cliUnknown = invoke(['qa', 'static', 'no-such-skill', '--scope', 'package', '--json'], options)
    assert.equal(cliUnknown.code, 1)
    const parsed = JSON.parse(cliUnknown.out) as QaStaticReport
    assert.equal(parsed.checked, 0)
    assert.deepEqual(parsed.unknownTargets, ['no-such-skill'])
    const cliAgent = invoke(['qa', 'static', 'agent', 'ghost', '--scope', 'package', '--json'], options)
    assert.equal(cliAgent.code, 1)
    assert.deepEqual((JSON.parse(cliAgent.out) as QaStaticReport).unknownTargets, ['agent:ghost'])

    writeSkill(pkg, 'warn-skill', '---\nname: warn-skill\ndescription: "Build a template for team notes."\n---\n\n# Artifact\n\n## Phase 1: Gather\n\nCollect notes.\n\n## Phase 2: Draft\n\nProduce the template as an artifact. Stop here.\n')
    const allResponse = invoke(['qa', 'static', 'all', '--scope', 'package', '--json'], options)
    assert.equal(allResponse.code, 0, allResponse.err)
    const allReport = JSON.parse(allResponse.out) as QaStaticReport
    assert.deepEqual(allReport.unknownTargets, [])
    assert.equal(allReport.skills.length, 2)
    assert.ok(allReport.summary.warnings >= 1)
  })
})

describe('QA static false-positive reductions (IMP-12)', () => {
  it('marks explicit read-only skill wording as approval not applicable on shipped skills', () => {
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    for (const name of ['ux-review', 'code-review', 'asset-audit', 'scope-check']) {
      const report = runQaStatic(env, name)
      const checks = checksOf(report, name)
      assert.equal(checks.get('approval')?.status, 'PASS', `${name}: ${checks.get('approval')?.detail}`)
      assert.match(checks.get('approval')?.detail ?? '', /not applicable|read-only/iu)
      assert.equal(report.skills[0]?.verdict, 'COMPLIANT', `${name}: ${report.skills[0]?.checks.filter((c) => c.status !== 'PASS').map((c) => `${c.id}:${c.detail}`).join('; ')}`)
    }
    for (const name of ['sprint-status', 'next-step']) {
      const checks = checksOf(runQaStatic(env, name), name)
      assert.equal(checks.get('approval')?.status, 'PASS', `${name}: ${checks.get('approval')?.detail}`)
      assert.match(checks.get('approval')?.detail ?? '', /not applicable|read-only/iu)
    }
  })

  it('keeps approval failures when a read-only claim coexists with unapproved writes', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'mixed-readonly', skill('mixed-readonly', 'Review and assess a sample.', 'This skill is read-only for source files. Write the report to disk with the findings.'))
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const checks = checksOf(runQaStatic(env, 'mixed-readonly'), 'mixed-readonly')
    assert.equal(checks.get('approval')?.status, 'FAIL', checks.get('approval')?.detail)
  })

  it('accepts caller-delegated question wording but still flags direct subagent question tools', () => {
    const pkg = packageFixture()
    writeAgent(pkg, 'delegated-role', `---
name: delegated-role
description: "Owns release records and operational reports."
---

# Delegated Role

You own release records and must not write game code.

## Escalation

When a decision needs the user, ask the user for it in your reply.
If an orchestrator spawned you, it puts the question to the user.
`)
    writeAgent(pkg, 'tool-role', `---
name: tool-role
description: "Owns generic work."
---

# Tool Role

You own generic work. Call \`ask_user_question\` to ask the user before proceeding.
If an orchestrator spawned you, it puts the question to the user.
`)
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const delegated = runQaStatic(env, 'agent:delegated-role').agents[0]
    assert.equal(delegated?.checks.find((item) => item.id === 'questions')?.status, 'PASS', delegated?.checks.find((item) => item.id === 'questions')?.detail)
    assert.ok(delegated?.checks.every((item) => item.status === 'PASS'))
    const tool = runQaStatic(env, 'agent:tool-role').agents[0]
    assert.equal(tool?.checks.find((item) => item.id === 'questions')?.status, 'WARN')
  })

  it('clears question false positives across all shipped role cards', () => {
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    const report = runQaStatic(env, 'all')
    assert.equal(report.agents.length, 49)
    for (const agent of report.agents) {
      const observations = agent.checks.filter((item) => item.status !== 'PASS')
      assert.deepEqual(observations, [], `${agent.name}: ${observations.map((item) => `${item.id}:${item.status}:${item.detail}`).join('; ')}`)
    }
  })
})

describe('QA CLI shared strict parser (BUG-22 QA side)', () => {
  it('rejects switch values and flag-looking option values while preserving usage exit 2', () => {
    const pkg = packageFixture()
    writeSkill(pkg, 'sample-skill', VALID_SKILL)
    const options: QaCliOptions = { packageRoot: pkg, cwd: pkg }
    const switchValue = invoke(['qa', 'static', 'sample-skill', '--scope', 'package', '--json=false'], options)
    assert.equal(switchValue.code, 2)
    assert.match(switchValue.err, /--json does not take a value/u)
    const flagLookalike = invoke(['qa', 'record', 'spec', 'sample-skill', '--verdict', '--json', '--date', '2026-12-20'], options)
    assert.equal(flagLookalike.code, 2)
    assert.match(flagLookalike.err, /--verdict needs a value/u)
    const scopeLookalike = invoke(['qa', 'static', 'sample-skill', '--scope', '--json'], options)
    assert.equal(scopeLookalike.code, 2)
    assert.match(scopeLookalike.err, /--scope needs a value/u)
    assert.equal(invoke(['qa', 'static', 'sample-skill', '--scope', 'package', '--bogus'], options).code, 2)
    assert.equal(invoke(['qa', 'static', 'sample-skill', '--scope=package', '--json'], options).code, 0)
    assert.equal(invoke(['qa', 'static', '--help'], options).code, 0)
  })
})
