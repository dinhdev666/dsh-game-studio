import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  buildQaContext, formatAuditReport, formatContextReport, formatRecordResult, formatStaticReport, formatValidationReport,
  recordQaResult, resolveQaEnvironment, runQaAudit, runQaCli, runQaStatic, validateQaAssets, type QaAuditReport,
  type QaCliOptions, type QaContextReport, type QaRecordResult, type QaStaticReport, type QaValidationReport,
} from '../src/qa/index.js'
import { initializeWorkspace } from '../src/workspace/init.js'

const REPO = resolve(import.meta.dirname, '..')
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function workspaceFixture(): string {
  const root = temp('dsh-qa-workspace-')
  mkdirSync(join(root, '.dsh/docs'), { recursive: true })
  cpSync(join(REPO, 'studio/qa'), join(root, '.dsh/qa'), { recursive: true })
  cpSync(join(REPO, 'studio/skills'), join(root, '.dsh/skills'), { recursive: true })
  cpSync(join(REPO, 'studio/agents'), join(root, '.dsh/agents'), { recursive: true })
  cpSync(join(REPO, 'studio/docs/studio-rules.md'), join(root, '.dsh/docs/studio-rules.md'))
  writeFileSync(join(root, '.dsh/game-studio.json'), '{"name":"dsh-game-studio","schemaVersion":1,"version":"1.3.0"}\n')
  return root
}

function invoke(argv: readonly string[], options: QaCliOptions): { code: number; out: string; err: string } {
  let out = ''
  let err = ''
  const code = runQaCli(argv, { ...options, stdout: (text) => { out += text }, stderr: (text) => { err += text } })
  return { code, out, err }
}

describe('native QA scope, audit and context', () => {
  it('auto-selects workspace scope and audits 75 skills, 49 agents and 3 exempt aliases', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    assert.equal(env.scope, 'workspace')
    assert.equal(env.assetsDir, join(root, '.dsh/qa'))
    assert.equal(env.stateDir, join(root, '.dsh/qa-state'))
    const report = runQaAudit(env)
    assert.deepEqual(report.counts, { skills: 75, agents: 49, skillSpecs: 75, agentSpecs: 49, aliases: 3 })
    assert.deepEqual(report.missingFromCatalog, [])
    assert.deepEqual(report.missingTargets, [])
    assert.deepEqual(report.missingSpecs, [])
    assert.deepEqual(report.aliases.map((alias) => alias.name), ['changelog', 'help', 'settings'])
    assert.ok(report.skills.every((row) => row.hasSpec && row.present && row.catalogued))
    assert.ok(report.agents.every((row) => row.hasSpec && row.present && row.catalogued))
    assert.ok(report.skills.every((row) => row.lastSpec === undefined && row.lastStatic === undefined))
    const human = formatAuditReport(report)
    assert.match(human, /SKILLS \(75 total\)/u)
    assert.match(human, /Aliases \(intentional, excluded from coverage gaps\): changelog -> write-changelog, help -> next-step, settings -> project-settings/u)
  })

  it('package scope reads canonical assets and defaults to read-only package before initialization', () => {
    const uninitialized = temp('dsh-qa-uninit-')
    const env = resolveQaEnvironment({ packageRoot: REPO, root: uninitialized })
    assert.equal(env.scope, 'package')
    assert.equal(env.assetsDir, join(REPO, 'studio/qa'))
    assert.equal(env.stateDir, undefined)
    const report = runQaAudit(env)
    assert.deepEqual(report.counts, { skills: 75, agents: 49, skillSpecs: 75, agentSpecs: 49, aliases: 3 })
    assert.equal(report.skills.some((row) => row.lastSpec !== undefined), false)
    const staticAll = runQaStatic(env, 'all')
    assert.equal(staticAll.skills.length, 75)
    assert.equal(staticAll.agents.length, 49)
    assert.equal(staticAll.total, 124)
    assert.equal(formatStaticReport(staticAll).includes('Scope: package'), true)
  })

  it('audit surfaces custom skills, missing targets and missing specs', () => {
    const root = workspaceFixture()
    mkdirSync(join(root, '.dsh/skills/custom-skill'), { recursive: true })
    writeFileSync(join(root, '.dsh/skills/custom-skill/SKILL.md'), '---\nname: custom-skill\ndescription: "Custom workflow."\n---\n\n# Custom\n')
    rmSync(join(root, '.dsh/skills/write-changelog'), { recursive: true, force: true })
    rmSync(join(root, '.dsh/qa/specs/agents/directors/producer.md'))
    const report = runQaAudit(resolveQaEnvironment({ packageRoot: REPO, root }))
    assert.deepEqual(report.missingFromCatalog, ['custom-skill'])
    assert.deepEqual(report.missingTargets, ['write-changelog'])
    assert.deepEqual(report.missingSpecs, ['producer'])
    assert.equal(report.counts.skills, 76)
    assert.equal(report.counts.skillSpecs, 75)
    assert.equal(report.skills.find((row) => row.name === 'custom-skill')?.catalogued, false)
    assert.equal(report.agents.find((row) => row.name === 'producer')?.hasSpec, false)
  })

  it('builds spec and category context from target files, project guidance and rubric', () => {
    const root = workspaceFixture()
    writeFileSync(join(root, 'AGENTS.md'), '# Project instructions\n\nKeep tests green.\n')
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const skill = buildQaContext(env, 'gate-check', 'spec')
    assert.equal(skill.kind, 'skill')
    assert.equal(skill.evaluation, 'spec')
    assert.equal(skill.target[0]?.role, 'skill')
    assert.ok(skill.target.some((file) => file.role === 'reference'))
    assert.match(skill.target[0]?.content ?? '', /name: gate-check/u)
    assert.match(skill.spec?.content ?? '', /DSH runtime adaptation/u)
    assert.ok(skill.context.some((file) => file.role === 'project-instructions' && file.content.includes('Keep tests green')))
    assert.ok(skill.context.some((file) => file.role === 'studio-rules' && file.content.includes('DSH Game Studio Rules')))
    assert.deepEqual(skill.verdicts, ['PASS', 'PARTIAL', 'FAIL', 'NOT ASSESSED'])
    assert.match(formatContextReport(skill), /DSH runtime adaptation/u)

    const category = buildQaContext(env, 'gate-check', 'category')
    assert.equal(category.rubricCategory, 'gate')
    assert.match(category.rubric?.section ?? '', /G1 — Review mode read/u)
    assert.deepEqual(category.verdicts, ['PASS', 'WARNINGS', 'FAIL', 'NOT ASSESSED'])

    const ux = buildQaContext(env, 'ux-review', 'category')
    assert.equal(ux.category, 'authoring')
    assert.equal(ux.rubricCategory, 'review')
    assert.match(ux.rubric?.section ?? '', /R1 — Read-only enforcement/u)
    assert.doesNotMatch(ux.rubric?.section ?? '', /A1 — Section-by-section/u)

    const role = buildQaContext(env, 'creative-director', 'spec')
    assert.equal(role.kind, 'agent')
    assert.equal(role.target[0]?.role, 'role-card')
    assert.match(role.target[0]?.content ?? '', /Creative Director/u)
    assert.match(role.spec?.content ?? '', /Frontmatter contains only non-empty/u)
    const roleCategory = buildQaContext(env, 'creative-director', 'category')
    assert.equal(roleCategory.rubricCategory, 'director')
    assert.match(roleCategory.rubric?.section ?? '', /D1 — Correct verdict vocabulary/u)

    assert.throws(() => buildQaContext(env, 'help', 'spec'), /intentional alias of 'next-step'/u)
    assert.throws(() => buildQaContext(env, 'no-such-entry', 'spec'), /no QA catalog entry/u)
  })

  it('serves context through CLI JSON and reports missing targets cleanly', () => {
    const root = workspaceFixture()
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const response = invoke(['qa', 'context', 'creative-director', '--mode', 'category', '--json'], options)
    assert.equal(response.code, 0)
    const report = JSON.parse(response.out) as QaContextReport
    assert.equal(report.scope, 'workspace')
    assert.equal(report.rubricCategory, 'director')
    assert.equal(report.evaluation, 'category')
    const missing = invoke(['qa', 'context', 'help', '--mode', 'spec'], options)
    assert.equal(missing.code, 1)
    assert.match(missing.err, /intentional alias/u)
    const noMode = invoke(['qa', 'context', 'gate-check'], options)
    assert.equal(noMode.code, 2)
    assert.match(noMode.err, /--mode spec or --mode category/u)
  })
})

describe('native QA record and validation', () => {
  it('records spec and category results in validated workspace history and survives refresh', () => {
    const root = workspaceFixture()
    const reportFile = join(temp('dsh-qa-report-'), 'report.md')
    writeFileSync(reportFile, '# Gate Spec Report\n\nOverall Verdict: PASS\n')
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const recorded = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PASS', '--report', reportFile, '--date', '2026-12-20', '--json'], options)
    assert.equal(recorded.code, 0, recorded.err)
    const result = JSON.parse(recorded.out) as QaRecordResult
    assert.equal(result.scope, 'workspace')
    assert.equal(result.reportPath, join(root, '.dsh/qa-state/results/skill-test-spec-gate-check-2026-12-20.md'))
    assert.match(readFileSync(result.reportPath ?? '', 'utf8'), /Overall Verdict: PASS/u)
    const history = JSON.parse(readFileSync(join(root, '.dsh/qa-state/records.json'), 'utf8')) as { entries: Record<string, { spec?: { result: string; date: string; report?: string } }> }
    assert.equal(history.entries['skill:gate-check']?.spec?.result, 'PASS')
    assert.equal(history.entries['skill:gate-check']?.spec?.date, '2026-12-20')
    assert.equal(history.entries['skill:gate-check']?.spec?.report, 'results/skill-test-spec-gate-check-2026-12-20.md')

    const category = invoke(['qa', 'record', 'category', 'gate-check', '--verdict', 'FAIL', '--date', '2026-12-21'], options)
    assert.equal(category.code, 0, category.err)
    assert.match(category.out, /Recorded category FAIL for gate-check/u)
    const staticRecord = recordQaResult(resolveQaEnvironment({ packageRoot: REPO, root }), {
      dimension: 'static', name: 'gate-check', verdict: 'WARNINGS', date: '2026-12-22',
    })
    assert.equal(staticRecord.dimension, 'static')
    const audit = runQaAudit(resolveQaEnvironment({ packageRoot: REPO, root }))
    const row = audit.skills.find((entry) => entry.name === 'gate-check')
    assert.equal(row?.lastSpecResult, 'PASS')
    assert.equal(row?.lastCategoryResult, 'FAIL')
    assert.equal(row?.lastStaticResult, 'WARNINGS')

    initializeWorkspace({ target: root, packageRoot: REPO, refresh: true })
    const afterRefresh = runQaAudit(resolveQaEnvironment({ packageRoot: REPO, root }))
    assert.equal(afterRefresh.skills.find((entry) => entry.name === 'gate-check')?.lastSpecResult, 'PASS')
    assert.equal(existsSync(join(root, '.dsh/qa-state/results/skill-test-spec-gate-check-2026-12-20.md')), true)
  })

  it('validates verdicts, dates, names and refuses package scope and role-card static records', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    assert.throws(() => recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'APPROVED' }), /invalid spec verdict/u)
    assert.throws(() => recordQaResult(env, { dimension: 'category', name: 'gate-check', verdict: 'WARN' }), /invalid category verdict/u)
    assert.throws(() => recordQaResult(env, { dimension: 'static', name: 'gate-check', verdict: 'COMPLIANT', date: '2026-02-30' }), /invalid date/u)
    assert.throws(() => recordQaResult(env, { dimension: 'spec', name: 'missing-skill', verdict: 'PASS' }), /not a catalogued/u)
    assert.throws(() => recordQaResult(env, { dimension: 'static', name: 'creative-director', verdict: 'COMPLIANT' }), /skills only/u)
    const packageEnv = resolveQaEnvironment({ packageRoot: REPO, root, scope: 'package' })
    assert.throws(() => recordQaResult(packageEnv, { dimension: 'spec', name: 'gate-check', verdict: 'PASS' }), /workspace scope/u)
    assert.equal(existsSync(join(root, '.dsh/qa-state/records.json')), false)
    const cli = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'NOT-A-VERDICT'], { packageRoot: REPO, cwd: root })
    assert.equal(cli.code, 1)
    assert.match(cli.err, /invalid spec verdict/u)
    const packageCli = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PASS', '--scope', 'package'], { packageRoot: REPO, cwd: root })
    assert.equal(packageCli.code, 1)
    assert.match(packageCli.err, /workspace scope/u)
  })

  it('supports stdin reports and emits human record output', () => {
    const root = workspaceFixture()
    const result = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PARTIAL', '--date', '2026-12-23', '--report', '-'], {
      packageRoot: REPO, cwd: root, stdin: () => '# Partial report\n\nOne case partial.\n',
    })
    assert.equal(result.code, 0, result.err)
    assert.match(result.out, /Recorded spec PARTIAL for gate-check/u)
    assert.match(readFileSync(join(root, '.dsh/qa-state/results/skill-test-spec-gate-check-2026-12-23.md'), 'utf8'), /One case partial/u)
    assert.match(formatRecordResult(JSON.parse(JSON.stringify({
      mode: 'record', scope: 'workspace', name: 'gate-check', dimension: 'spec', verdict: 'PARTIAL', date: '2026-12-23', historyPath: 'records.json',
    })) as QaRecordResult), /Recorded spec PARTIAL/u)
  })

  it('validates packaged assets via CLI and exits nonzero on broken assets', () => {
    const options: QaCliOptions = { packageRoot: REPO, cwd: REPO }
    const valid = invoke(['qa', 'validate', '--scope', 'package', '--json'], options)
    assert.equal(valid.code, 0, valid.err)
    const report = JSON.parse(valid.out) as QaValidationReport
    assert.equal(report.valid, true)
    assert.deepEqual(report.counts, { skills: 75, agents: 49, specs: 124, templates: 2, rubricMetrics: 57 })
    assert.match(formatValidationReport(report), /QA asset validation: PASS/u)
    const invalid = validateQaAssets(resolveQaEnvironment({ packageRoot: temp('dsh-qa-empty-pkg-'), scope: 'package' }))
    assert.equal(invalid.valid, false)
    assert.ok(invalid.issues.some((issue) => issue.code === 'catalog'))
  })

  it('returns structured JSON audit and static reports through the CLI', () => {
    const root = workspaceFixture()
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const audit = invoke(['qa', 'audit', '--json'], options)
    assert.equal(audit.code, 0, audit.err)
    const auditReport = JSON.parse(audit.out) as QaAuditReport
    assert.equal(auditReport.scope, 'workspace')
    assert.equal(auditReport.counts.aliases, 3)
    const staticResult = invoke(['qa', 'static', 'all', '--json'], options)
    assert.equal(staticResult.code, 0, staticResult.err)
    const staticReport = JSON.parse(staticResult.out) as QaStaticReport
    assert.equal(staticReport.skills.length, 75)
    assert.equal(staticReport.agents.length, 49)
    assert.equal(staticReport.total, 124)
  })
})
