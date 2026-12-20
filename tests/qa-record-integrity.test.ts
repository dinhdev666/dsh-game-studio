import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, it } from 'node:test'
import {
  formatAuditReport, inspectQaHistory, loadQaCatalog, recordQaResult, resolveQaEnvironment, runQaAudit, runQaCli,
  type QaCliOptions,
} from '../src/qa/index.js'

const REPO = resolve(import.meta.dirname, '..')
const HISTORY_FILE = '.dsh/qa-state/records.json'
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function workspaceFixture(): string {
  const root = temp('dsh-qa-record-')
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

describe('QA history integrity (BUG-14)', () => {
  it('distinguishes absent history from corrupt, wrong-shape, unsupported and unreadable history', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const historyPath = join(root, HISTORY_FILE)
    mkdirSync(join(root, '.dsh/qa-state'), { recursive: true })

    assert.equal(inspectQaHistory(env).status, 'absent')
    assert.equal(inspectQaHistory(env).history.entries && Object.keys(inspectQaHistory(env).history.entries).length, 0)

    for (const [label, bytes, status] of [
      ['truncated', '{"schemaVersion":1,"entries":{"skill:gate-check":{"spec":{"date":"2026-12-20","result":"PASS"}}}', 'invalid'],
      ['not-object', '[]', 'invalid'],
      ['wrong-entries', '{"schemaVersion":1,"entries":[]}', 'invalid'],
      ['malformed-record', '{"schemaVersion":1,"entries":{"skill:gate-check":{"spec":{"date":"2026-12-20"}}}}', 'invalid'],
      ['unknown-dimension', '{"schemaVersion":1,"entries":{"skill:gate-check":{"static":1,"mystery":{"date":"2026-12-20","result":"PASS"}}}}', 'invalid'],
      ['future-schema', '{"schemaVersion":2,"entries":{}}', 'unsupported'],
    ] as const) {
      writeFileSync(historyPath, bytes)
      const inspected = inspectQaHistory(env)
      assert.equal(inspected.status, status, label)
      assert.match(inspected.reason ?? '', /\S/u, `${label} carries a diagnostic`)
    }

    rmSync(historyPath)
    mkdirSync(historyPath)
    assert.equal(inspectQaHistory(env).status, 'unreadable')
    assert.equal(inspectQaHistory(env).history.schemaVersion, 1)
  })

  it('refuses to overwrite corrupt, unsupported or unreadable history and leaves bytes unchanged', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const historyPath = join(root, HISTORY_FILE)
    mkdirSync(join(root, '.dsh/qa-state'), { recursive: true })
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    for (const bytes of [
      '{"schemaVersion":1,"entries":{"skill:gate-check":{"spec":{"date":"2026-12-20","result":"PASS"}}}',
      '{"schemaVersion":2,"entries":{}}',
      '{"schemaVersion":1,"entries":[]}',
    ]) {
      writeFileSync(historyPath, bytes)
      assert.throws(
        () => recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: '# Report\n' }),
        /refus|invalid|unsupported|corrupt|history/iu,
      )
      assert.equal(readFileSync(historyPath, 'utf8'), bytes)
      assert.equal(existsSync(join(root, '.dsh/qa-state/results')), false)
      const cli = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PASS', '--date', '2026-12-20', '--report', '-'], {
        ...options, stdin: () => '# Report\n',
      })
      assert.equal(cli.code, 1)
      assert.match(cli.err, /history/iu)
      assert.equal(readFileSync(historyPath, 'utf8'), bytes)
      assert.equal(existsSync(join(root, '.dsh/qa-state/results')), false)
    }

    rmSync(historyPath, { force: true })
    mkdirSync(historyPath)
    assert.throws(
      () => recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20' }),
      /history/iu,
    )
    rmSync(historyPath, { recursive: true })
    const created = recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20' })
    assert.equal(created.verdict, 'PASS')
    assert.equal(JSON.parse(readFileSync(historyPath, 'utf8')).entries['skill:gate-check'].spec.result, 'PASS')
  })

  it('keeps audit graceful on corrupt history while surfacing the diagnostic', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const historyPath = join(root, HISTORY_FILE)
    mkdirSync(join(root, '.dsh/qa-state'), { recursive: true })
    writeFileSync(historyPath, '{"schemaVersion":1,"entries":')
    const report = runQaAudit(env)
    assert.equal(report.counts.skills, 75)
    assert.equal(report.skills.every((row) => row.lastSpec === undefined), true)
    assert.equal(report.historyStatus, 'invalid')
    assert.match(report.historyError ?? '', /history|JSON|invalid/iu)
    assert.match(formatAuditReport(report), /history/iu)
  })
})

describe('QA target slugs and report containment (BUG-15)', () => {
  it('rejects unsafe catalog names and unsafe record target names', () => {
    for (const bad of ['x/../../escape', 'x\\y', '..', '.hidden', '-leading', 'Upper', 'with space', 'under_score', '']) {
      const assets = temp('dsh-qa-bad-catalog-')
      cpSync(join(REPO, 'studio/qa'), assets, { recursive: true })
      const catalogPath = join(assets, 'catalog.json')
      const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as { skills: { name: string }[] }
      const first = catalog.skills[0]
      assert.ok(first !== undefined)
      first.name = bad
      writeFileSync(catalogPath, JSON.stringify(catalog))
      assert.throws(() => loadQaCatalog(assets), /name|slug|invalid/iu, `catalog name ${JSON.stringify(bad)}`)
    }
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    assert.equal(env.stateDir, join(root, '.dsh/qa-state'))
    for (const bad of ['x/../../../../qa-escape-probe', 'x\\y', '..', '.hidden', '-leading', 'upper-name', 'name with space']) {
      assert.throws(
        () => recordQaResult(env, { dimension: 'spec', name: bad, verdict: 'PASS', date: '2026-12-20', report: '# Report\n' }),
        /invalid target name|not a catalogued/iu,
        `record name ${JSON.stringify(bad)}`,
      )
      assert.equal(existsSync(join(root, '.dsh/qa-state/results')), false)
    }
  })

  it('writes valid reports inside .dsh/qa-state/results and refuses symlinked report directories', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const result = recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: '# Report\n' })
    assert.ok(result.reportPath !== undefined)
    assert.equal(result.reportPath, join(root, '.dsh/qa-state/results/skill-test-spec-gate-check-2026-12-20.md'))
    assert.equal(result.reportPath.startsWith(`${join(root, '.dsh/qa-state')}/`), true)
    assert.match(readFileSync(result.reportPath, 'utf8'), /# Report/u)

    const root2 = workspaceFixture()
    const outside = temp('dsh-qa-outside-')
    mkdirSync(join(root2, '.dsh/qa-state'), { recursive: true })
    symlinkSync(outside, join(root2, '.dsh/qa-state/results'))
    const env2 = resolveQaEnvironment({ packageRoot: REPO, root: root2 })
    assert.throws(
      () => recordQaResult(env2, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: '# Escape\n' }),
      /report path|escapes|outside|unsafe/iu,
    )
    assert.deepEqual(readdirSync(outside), [])
    assert.equal(existsSync(join(root2, HISTORY_FILE)), false)
  })
})

describe('QA recording ordering, liveness and durability (BUG-25)', () => {
  it('uses the local calendar date for the default record date', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const previous = process.env.TZ
    process.env.TZ = 'Asia/Saigon'
    try {
      const now = new Date('2026-12-20T18:30:00Z') // 2026-12-21 01:30 local, still 2026-12-20 UTC
      assert.equal(now.toISOString().slice(0, 10), '2026-12-20')
      const result = recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', now: () => now })
      assert.equal(result.date, '2026-12-21')
      const cli = invoke(['qa', 'record', 'category', 'gate-check', '--verdict', 'PASS', '--json'], {
        packageRoot: REPO, cwd: root, now: () => now,
      })
      assert.equal(cli.code, 0, cli.err)
      assert.equal(JSON.parse(cli.out).date, '2026-12-21')
    } finally {
      if (previous === undefined) delete process.env.TZ
      else process.env.TZ = previous
    }
  })

  it('requires the target to exist live unless --allow-missing is explicit', () => {
    const root = workspaceFixture()
    rmSync(join(root, '.dsh/skills/gate-check'), { recursive: true, force: true })
    rmSync(join(root, '.dsh/agents/creative-director.md'))
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    assert.throws(
      () => recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20' }),
      /does not exist in this workspace|not present in this workspace/iu,
    )
    assert.throws(
      () => recordQaResult(env, { dimension: 'category', name: 'creative-director', verdict: 'PASS', date: '2026-12-20' }),
      /does not exist in this workspace|not present in this workspace/iu,
    )
    assert.equal(existsSync(join(root, HISTORY_FILE)), false)

    const denied = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PASS', '--date', '2026-12-20'], options)
    assert.equal(denied.code, 1)
    assert.match(denied.err, /workspace/iu)
    assert.equal(existsSync(join(root, HISTORY_FILE)), false)

    const allowed = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PASS', '--date', '2026-12-20', '--allow-missing', '--json'], options)
    assert.equal(allowed.code, 0, allowed.err)
    assert.equal(JSON.parse(allowed.out).verdict, 'PASS')
    assert.equal(existsSync(join(root, HISTORY_FILE)), true)

    const categoryAllowed = recordQaResult(env, {
      dimension: 'category', name: 'creative-director', verdict: 'PASS', date: '2026-12-20', allowMissing: true,
    })
    assert.equal(categoryAllowed.name, 'creative-director')
  })

  it('rejects backdated results, allows same-date re-records and later dates per dimension', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const historyPath = join(root, HISTORY_FILE)
    recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: '# First\n' })
    const before = readFileSync(historyPath, 'utf8')
    assert.throws(
      () => recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'FAIL', date: '2026-12-19', report: '# Older\n' }),
      /older than|backdated|earlier than/iu,
    )
    assert.equal(readFileSync(historyPath, 'utf8'), before)
    assert.equal(readFileSync(join(root, '.dsh/qa-state/results/skill-test-spec-gate-check-2026-12-20.md'), 'utf8'), '# First\n')

    const cli = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'FAIL', '--date', '2026-12-18'], { packageRoot: REPO, cwd: root })
    assert.equal(cli.code, 1)
    assert.match(cli.err, /older than|backdated|earlier than/iu)
    assert.equal(readFileSync(historyPath, 'utf8'), before)

    recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PARTIAL', date: '2026-12-20', report: '# Second\n' })
    let history = JSON.parse(readFileSync(historyPath, 'utf8'))
    assert.equal(history.entries['skill:gate-check'].spec.result, 'PARTIAL')
    assert.equal(readFileSync(join(root, '.dsh/qa-state/results/skill-test-spec-gate-check-2026-12-20.md'), 'utf8'), '# Second\n')

    recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-21' })
    history = JSON.parse(readFileSync(historyPath, 'utf8'))
    assert.equal(history.entries['skill:gate-check'].spec.date, '2026-12-21')

    // A different dimension starts from its own history and may carry an earlier date.
    recordQaResult(env, { dimension: 'category', name: 'gate-check', verdict: 'WARNINGS', date: '2026-12-01' })
    history = JSON.parse(readFileSync(historyPath, 'utf8'))
    assert.equal(history.entries['skill:gate-check'].category.date, '2026-12-01')
    assert.equal(history.entries['skill:gate-check'].spec.date, '2026-12-21')
  })

  it('serializes concurrent records from separate processes without losing history', async () => {
    const root = workspaceFixture()
    const names = ['gate-check', 'code-review', 'asset-audit', 'scope-check', 'bug-triage', 'perf-profile', 'sprint-status', 'next-step']
    const gate = join(temp('dsh-qa-gate-'), 'go')
    const script = join(temp('dsh-qa-child-'), 'record.ts')
    const importUrl = pathToFileURL(join(REPO, 'src/qa/index.ts')).href
    writeFileSync(script, [
      `import { existsSync, writeFileSync } from 'node:fs'`,
      `import { recordQaResult, resolveQaEnvironment } from ${JSON.stringify(importUrl)}`,
      `const [root, name, gateFile] = process.argv.slice(2)`,
      `const pause = new Int32Array(new SharedArrayBuffer(4))`,
      `while (!existsSync(gateFile)) Atomics.wait(pause, 0, 0, 5)`,
      `const env = resolveQaEnvironment({ packageRoot: ${JSON.stringify(REPO)}, root })`,
      `try {`,
      `  recordQaResult(env, { dimension: 'spec', name, verdict: 'PASS', date: '2026-12-20', report: '# Report ' + name + '\\n' + 'x'.repeat(64 * 1024) })`,
      `} catch (error) { console.error(String(error)); process.exit(1) }`,
    ].join('\n'))
    const tsxCli = join(REPO, 'node_modules/tsx/dist/cli.mjs')
    const children = names.map((name) => new Promise<{ code: number | null; err: string }>((resolveChild, rejectChild) => {
      const child = spawn(process.execPath, [tsxCli, script, root, name, gate], { cwd: REPO, stdio: ['ignore', 'ignore', 'pipe'] })
      let err = ''
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => { err += chunk })
      child.on('error', rejectChild)
      child.on('close', (code) => resolveChild({ code, err }))
    }))
    // Give every process time to reach the barrier, then release them together.
    await new Promise((resolveWait) => setTimeout(resolveWait, 2000))
    writeFileSync(gate, 'go\n')
    const results = await Promise.all(children)
    for (const [index, result] of results.entries()) assert.equal(result.code, 0, `${names[index]}: ${result.err}`)
    const history = JSON.parse(readFileSync(join(root, HISTORY_FILE), 'utf8')) as { entries: Record<string, { spec?: { result: string } }> }
    for (const name of names) {
      assert.equal(history.entries[`skill:${name}`]?.spec?.result, 'PASS', `missing history for ${name}`)
      assert.equal(existsSync(join(root, `.dsh/qa-state/results/skill-test-spec-${name}-2026-12-20.md`)), true, `missing report for ${name}`)
    }
    const leftovers = readdirSync(join(root, '.dsh/qa-state')).filter((entry) => entry.endsWith('.tmp') || entry.endsWith('.lock'))
    assert.deepEqual(leftovers, [])
  })

  it('commits report and history together or cleans up staged files on failure', {
    skip: typeof process.getuid === 'function' && process.getuid() === 0 ? 'root bypasses directory permissions' : false,
  }, () => {
    // Report destination is blocked: history must stay untouched and no temp files remain.
    const blocked = workspaceFixture()
    const blockedEnv = resolveQaEnvironment({ packageRoot: REPO, root: blocked })
    mkdirSync(join(blocked, '.dsh/qa-state/results/skill-test-spec-gate-check-2026-12-20.md'), { recursive: true })
    assert.throws(() => recordQaResult(blockedEnv, {
      dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: '# Blocked\n',
    }))
    assert.equal(existsSync(join(blocked, HISTORY_FILE)), false)
    assert.deepEqual(readdirSync(join(blocked, '.dsh/qa-state/results')), ['skill-test-spec-gate-check-2026-12-20.md'])
    assert.deepEqual(readdirSync(join(blocked, '.dsh/qa-state')), ['results'])

    // State directory is read-only after setup: the report must not be left behind as an orphan.
    const readonly = workspaceFixture()
    const stateDir = join(readonly, '.dsh/qa-state')
    mkdirSync(join(stateDir, 'results'), { recursive: true })
    chmodSync(stateDir, 0o555)
    try {
      const env = resolveQaEnvironment({ packageRoot: REPO, root: readonly })
      assert.throws(() => recordQaResult(env, {
        dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: '# Orphan check\n',
      }))
      assert.equal(existsSync(join(stateDir, 'results/skill-test-spec-gate-check-2026-12-20.md')), false)
      assert.equal(existsSync(join(stateDir, HISTORY_FILE)), false)
      assert.deepEqual(readdirSync(join(stateDir, 'results')), [])
    } finally {
      chmodSync(stateDir, 0o755)
    }
  })
})
