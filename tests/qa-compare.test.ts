import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  formatQaCompareReport, resolveQaEnvironment, runQaCli, runQaCompare, type QaCliOptions, type QaCompareReport,
} from '../src/qa/index.js'
import { formatQaCompareReport as formatDirect } from '../src/qa/compare.js'

const REPO = resolve(import.meta.dirname, '..')
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function workspaceFixture(): string {
  const root = temp('dsh-qa-compare-')
  mkdirSync(join(root, '.dsh/docs'), { recursive: true })
  cpSync(join(REPO, 'studio/qa'), join(root, '.dsh/qa'), { recursive: true })
  cpSync(join(REPO, 'studio/skills'), join(root, '.dsh/skills'), { recursive: true })
  cpSync(join(REPO, 'studio/agents'), join(root, '.dsh/agents'), { recursive: true })
  cpSync(join(REPO, 'studio/docs/studio-rules.md'), join(root, '.dsh/docs/studio-rules.md'))
  writeFileSync(join(root, '.dsh/game-studio.json'), '{"name":"dsh-game-studio","schemaVersion":1,"version":"1.3.0"}\n')
  return root
}

type HistoryEntries = Record<string, Partial<Record<'static' | 'spec' | 'category', { date: string; result: string; report?: string }>>>

function history(entries: HistoryEntries): string {
  return `${JSON.stringify({ schemaVersion: 1, entries }, null, 2)}\n`
}

function writeCurrent(root: string, entries: HistoryEntries): void {
  mkdirSync(join(root, '.dsh/qa-state'), { recursive: true })
  writeFileSync(join(root, '.dsh/qa-state/records.json'), history(entries))
}

function writeBaseline(entries: HistoryEntries): string {
  const path = join(temp('dsh-qa-baseline-'), 'baseline.json')
  writeFileSync(path, history(entries))
  return path
}

function invoke(argv: readonly string[], options: QaCliOptions): { code: number; out: string; err: string } {
  let out = ''
  let err = ''
  const code = runQaCli(argv, { ...options, stdout: (text) => { out += text }, stderr: (text) => { err += text } })
  return { code, out, err }
}

describe('QA baseline comparison (FEAT-03)', () => {
  it('reports improved and unchanged verdicts, ranking only judgement vocabulary', () => {
    const root = workspaceFixture()
    writeCurrent(root, { 'skill:gate-check': { spec: { date: '2026-12-21', result: 'PASS' } } })
    const baseline = writeBaseline({ 'skill:gate-check': { spec: { date: '2026-12-20', result: 'PARTIAL' } } })
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const improved = invoke(['qa', 'compare', '--baseline', baseline, '--json'], options)
    assert.equal(improved.code, 0, improved.err)
    const report = JSON.parse(improved.out) as QaCompareReport
    assert.equal(report.mode, 'compare')
    assert.equal(report.scope, 'workspace')
    assert.equal(report.baseline, baseline)
    assert.equal(report.summary.improved, 1)
    assert.equal(report.summary.regressed, 0)
    assert.equal(report.summary.unchanged, 0)
    assert.equal(report.regressed, false)
    assert.deepEqual(report.entries.map((entry) => [entry.key, entry.dimension, entry.status, entry.baselineResult, entry.currentResult]), [
      ['skill:gate-check', 'spec', 'improved', 'PARTIAL', 'PASS'],
    ])

    writeCurrent(root, { 'skill:gate-check': { spec: { date: '2026-12-21', result: 'PASS' } } })
    const unchangedBaseline = writeBaseline({ 'skill:gate-check': { spec: { date: '2026-12-20', result: 'PASS' } } })
    const unchanged = invoke(['qa', 'compare', '--baseline', unchangedBaseline], options)
    assert.equal(unchanged.code, 0, unchanged.err)
    assert.match(unchanged.out, /Improved: 0/u)
    assert.match(unchanged.out, /Unchanged: 1/u)
    assert.match(unchanged.out, /PASS -> PASS/u)
  })

  it('reports regressions with deterministic exit 1 and JSON', () => {
    const root = workspaceFixture()
    writeCurrent(root, { 'skill:gate-check': { spec: { date: '2026-12-21', result: 'FAIL' }, static: { date: '2026-12-21', result: 'WARNINGS' } } })
    const baseline = writeBaseline({ 'skill:gate-check': { spec: { date: '2026-12-20', result: 'PASS' }, static: { date: '2026-12-20', result: 'COMPLIANT' } } })
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const first = invoke(['qa', 'compare', '--baseline', baseline, '--json'], options)
    const second = invoke(['qa', 'compare', '--baseline', baseline, '--json'], options)
    assert.equal(first.code, 1)
    assert.equal(second.code, 1)
    assert.equal(first.out, second.out)
    const report = JSON.parse(first.out) as QaCompareReport
    assert.equal(report.regressed, true)
    assert.equal(report.summary.regressed, 2)
    assert.deepEqual(report.entries.map((entry) => entry.dimension), ['static', 'spec'])
    assert.ok(report.entries.every((entry) => entry.status === 'regressed'))
    assert.match(formatQaCompareReport(report), /REGRESSED/u)
    assert.equal(formatDirect(report), formatQaCompareReport(report))
  })

  it('distinguishes new results from missing baseline coverage and fails on missing coverage', () => {
    const root = workspaceFixture()
    writeCurrent(root, {
      'skill:gate-check': { spec: { date: '2026-12-21', result: 'PASS' } },
      'skill:code-review': { spec: { date: '2026-12-21', result: 'PASS' } },
    })
    const baseline = writeBaseline({
      'skill:gate-check': { spec: { date: '2026-12-20', result: 'PASS' } },
      'agent:producer': { spec: { date: '2026-12-20', result: 'PASS' } },
    })
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const response = invoke(['qa', 'compare', '--baseline', baseline, '--json'], options)
    assert.equal(response.code, 1)
    const report = JSON.parse(response.out) as QaCompareReport
    assert.equal(report.summary.unchanged, 1)
    assert.equal(report.summary.new, 1)
    assert.equal(report.summary.missing, 1)
    assert.equal(report.entries.find((entry) => entry.key === 'skill:code-review')?.status, 'new')
    assert.equal(report.entries.find((entry) => entry.key === 'agent:producer')?.status, 'missing')
    assert.equal(report.entries.find((entry) => entry.key === 'agent:producer')?.currentResult, undefined)

    const text = invoke(['qa', 'compare', '--baseline', baseline], options)
    assert.equal(text.code, 1)
    assert.match(text.out, /MISSING/u)
    assert.match(text.out, /NEW/u)
  })

  it('treats a missing current history as empty coverage instead of a corrupt baseline', () => {
    const root = workspaceFixture()
    const baseline = writeBaseline({ 'skill:gate-check': { spec: { date: '2026-12-20', result: 'PASS' } } })
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const report = runQaCompare(env, { baselinePath: baseline })
    assert.equal(report.currentStatus, 'absent')
    assert.equal(report.summary.missing, 1)
    assert.equal(report.regressed, true)
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const response = invoke(['qa', 'compare', '--baseline', baseline, '--json'], options)
    assert.equal(response.code, 1)
    assert.equal(existsInState(root), false)
  })

  it('rejects corrupt, unsupported, missing or directory baselines with exit 1 and no write', () => {
    const root = workspaceFixture()
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const cases: [string, string][] = [
      ['truncated', '{"schemaVersion":1,"entries":{"skill:gate-check":{"spec":{"date":"2026-12-20","result":"PASS"}}}'],
      ['wrong-shape', '{"schemaVersion":1,"entries":[]}'],
      ['future-schema', '{"schemaVersion":2,"entries":{}}'],
      ['unknown-verdict', history({ 'skill:gate-check': { spec: { date: '2026-12-20', result: 'BANANA' } } })],
      ['unknown-dimension', history({ 'skill:gate-check': { static: { date: '2026-12-20', result: 'PASS' }, mystery: { date: '2026-12-20', result: 'PASS' } } as never })],
    ]
    for (const [label, bytes] of cases) {
      const path = join(temp('dsh-qa-bad-baseline-'), 'baseline.json')
      writeFileSync(path, bytes)
      const response = invoke(['qa', 'compare', '--baseline', path, '--json'], options)
      assert.equal(response.code, 1, label)
      assert.match(response.err, /baseline/iu, label)
      assert.match(response.err, /invalid|unsupported|unknown|verdict|shape|JSON/iu, label)
      assert.equal(response.out, '', label)
    }
    const directory = temp('dsh-qa-dir-baseline-')
    const directoryResponse = invoke(['qa', 'compare', '--baseline', directory], options)
    assert.equal(directoryResponse.code, 1)
    assert.match(directoryResponse.err, /baseline/iu)
    assert.equal(invoke(['qa', 'compare', '--baseline', join(root, 'missing.json')], options).code, 1)
    assert.equal(existsInState(root), false)
  })

  it('rejects corrupt current history and keeps package scope read-only', () => {
    const root = workspaceFixture()
    mkdirSync(join(root, '.dsh/qa-state'), { recursive: true })
    writeFileSync(join(root, '.dsh/qa-state/records.json'), '{"schemaVersion":1,"entries":')
    const baseline = writeBaseline({ 'skill:gate-check': { spec: { date: '2026-12-20', result: 'PASS' } } })
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const corrupt = invoke(['qa', 'compare', '--baseline', baseline, '--json'], options)
    assert.equal(corrupt.code, 1)
    assert.match(corrupt.err, /current|history/iu)
    assert.equal(readFileSync(join(root, '.dsh/qa-state/records.json'), 'utf8'), '{"schemaVersion":1,"entries":')

    const packageRoot = workspaceFixture()
    mkdirSync(join(packageRoot, '.dsh/qa-state'), { recursive: true })
    writeFileSync(join(packageRoot, '.dsh/qa-state/records.json'), history({ 'skill:gate-check': { spec: { date: '2026-12-20', result: 'PASS' } } }))
    const before = readFileSync(join(packageRoot, '.dsh/qa-state/records.json'), 'utf8', )
    // Package scope reads no workspace history and never writes.
    const packageResponse = invoke(['qa', 'compare', '--baseline', baseline, '--scope', 'package', '--root', packageRoot, '--json'], options)
    assert.equal(packageResponse.code, 1)
    const report = JSON.parse(packageResponse.out) as QaCompareReport
    assert.equal(report.scope, 'package')
    assert.equal(report.currentStatus, 'absent')
    assert.equal(readFileSync(join(packageRoot, '.dsh/qa-state/records.json'), 'utf8'), before)
  })

  it('requires --baseline and returns exit 2 for usage errors', () => {
    const root = workspaceFixture()
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const missing = invoke(['qa', 'compare', '--json'], options)
    assert.equal(missing.code, 2)
    assert.match(missing.err, /--baseline/u)
    const unknown = invoke(['qa', 'compare', '--baseline', 'x.json', '--bogus'], options)
    assert.equal(unknown.code, 2)
    assert.match(unknown.err, /unknown option --bogus/u)
    assert.equal(invoke(['qa', 'compare', 'extra', '--baseline', 'x.json'], options).code, 2)
    const help = invoke(['qa', 'compare', '--help'], options)
    assert.equal(help.code, 0)
    assert.match(help.out, /qa compare/u)
  })
})

function existsInState(root: string): boolean {
  try {
    readFileSync(join(root, '.dsh/qa-state/records.json'))
    return true
  } catch {
    return false
  }
}
