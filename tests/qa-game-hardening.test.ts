import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { runCli } from '../src/cli.js'
import { checkGameDirectory } from '../src/game/check.js'
import { writeGameProvenance } from '../src/game/provenance.js'
import {
  GUARD_AUDIT_RELATIVE, formatGuardAuditSummary, summarizeGuardAudit,
} from '../src/hooks/index.js'
import {
  recordQaResult, resolveQaEnvironment, runQaCli, writeQaBaseline,
} from '../src/qa/index.js'
import { createStudioSkillProvider } from '../src/skills/provider.js'
import { isReadonlyArray, useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()
const REPO = resolve(import.meta.dirname, '..')

function put(root: string, rel: string, content: string | Buffer): string {
  const file = join(root, ...rel.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  return file
}

function qaWorkspace(): string {
  const root = temporary.temp('dsh-qa-hardening-')
  mkdirSync(join(root, '.dsh/docs'), { recursive: true })
  cpSync(join(REPO, 'studio/qa'), join(root, '.dsh/qa'), { recursive: true })
  cpSync(join(REPO, 'studio/skills'), join(root, '.dsh/skills'), { recursive: true })
  cpSync(join(REPO, 'studio/agents'), join(root, '.dsh/agents'), { recursive: true })
  cpSync(join(REPO, 'studio/docs/studio-rules.md'), join(root, '.dsh/docs/studio-rules.md'))
  writeFileSync(join(root, '.dsh/game-studio.json'), '{"name":"dsh-game-studio","schemaVersion":1,"version":"1.3.0"}\n')
  return root
}

function qaCli(argv: readonly string[], cwd: string): { code: number; out: string; err: string } {
  let out = ''
  let err = ''
  const code = runQaCli(argv, { packageRoot: REPO, cwd, stdout: (text) => { out += text }, stderr: (text) => { err += text } })
  return { code, out, err }
}

function game(): string {
  const root = temporary.temp('dsh-game-hardening-')
  put(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
  put(root, 'main.js', 'export const value = 1\n')
  put(root, 'style.css', 'body { color: black; }\n')
  put(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
  return root
}

describe('QA record and history hardening', () => {
  it('refuses symlinked QA state directories and redirects no writes', () => {
    const root = qaWorkspace()
    const outside = temporary.temp('dsh-qa-outside-')
    symlinkSync(outside, join(root, '.dsh/qa-state'), 'dir')
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    assert.throws(
      () => recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: '# Report\n' }),
      /symlink|state|inside/iu,
    )
    assert.equal(existsSync(join(outside, 'records.json')), false)
    assert.equal(existsSync(join(outside, 'results')), false)
  })

  it('reclaims a stale lock and removes its own lock after recording', () => {
    const root = qaWorkspace()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const stateDir = join(root, '.dsh/qa-state')
    mkdirSync(stateDir, { recursive: true })
    const lock = join(stateDir, '.records.lock')
    writeFileSync(lock, 'stale-owner\n')
    const old = new Date(Date.now() - 60_000)
    utimesSync(lock, old, old)
    const result = recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20' })
    assert.equal(result.verdict, 'PASS')
    assert.equal(existsSync(lock), false)
  })

  it('rejects prototype verdict names during history validation', () => {
    const root = qaWorkspace()
    mkdirSync(join(root, '.dsh/qa-state'), { recursive: true })
    writeFileSync(join(root, '.dsh/qa-state/records.json'), JSON.stringify({
      schemaVersion: 1,
      entries: { 'skill:gate-check': { spec: { date: '2026-12-20', result: 'toString' } } },
    }))
    const result = qaCli(['qa', 'baseline', join(root, 'baseline.json')], root)
    assert.equal(result.code, 1)
    assert.match(result.err, /invalid|verdict|history/iu)
    assert.equal(existsSync(join(root, 'baseline.json')), false)
  })
})

describe('QA baseline snapshots and guard audit summary', () => {
  it('writes a baseline snapshot through the CLI and API', () => {
    const root = qaWorkspace()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20' })
    const baseline = join(root, 'exports', 'baseline.json')
    const written = writeQaBaseline(env, { baselinePath: baseline })
    assert.equal(written.mode, 'baseline')
    assert.equal(written.entries, 1)
    assert.deepEqual(JSON.parse(readFileSync(baseline, 'utf8')), JSON.parse(readFileSync(join(root, '.dsh/qa-state/records.json'), 'utf8')))
    const cli = qaCli(['qa', 'baseline', 'cli-baseline.json', '--json'], root)
    assert.equal(cli.code, 0, cli.err)
    const report = JSON.parse(cli.out) as { mode: string; baselinePath: string }
    assert.equal(report.mode, 'baseline')
    assert.equal(report.baselinePath, join(root, 'cli-baseline.json'))
    assert.equal(existsSync(join(root, 'cli-baseline.json')), true)
  })

  it('summarizes valid and malformed guard audit lines without exposing raw commands', () => {
    const root = temporary.temp('dsh-audit-summary-')
    const lines = [
      JSON.stringify({ ts: '2026-12-20T10:00:00.000Z', tool: 'bash', decision: 'allow', code: 'STUDIO_GUARD_ALLOW', summary: 'shell command allowed by guard', commandDigest: 'abc', commandLength: 4 }),
      JSON.stringify({ ts: '2026-12-20T10:00:01.000Z', tool: 'bash', decision: 'deny', code: 'STUDIO_NO_VERIFY', summary: 'git commit --no-verify', commandDigest: 'def', commandLength: 10 }),
      JSON.stringify({ ts: '2026-12-20T10:00:02.000Z', tool: 'read', decision: 'deny', code: 'STUDIO_READ_GUARD', summary: 'read refused' }),
      '{broken json',
      JSON.stringify({ ts: '2026-12-20T10:00:03.000Z', tool: 'bash', decision: 'maybe', code: 'X', summary: 'bad decision' }),
      JSON.stringify({ ts: '2026-12-20T10:00:04.000Z', tool: 'bash', decision: 'allow', code: 'toString', summary: 'prototype code' }),
    ].join('\n')
    put(root, GUARD_AUDIT_RELATIVE, `${lines}\n`)
    const report = summarizeGuardAudit(root, { limit: 2 })
    assert.equal(report.total, 6)
    assert.equal(report.valid, 4)
    assert.equal(report.malformed, 2)
    assert.deepEqual(report.byDecision, { allow: 2, deny: 2, warn: 0 })
    assert.equal(report.byCode.STUDIO_READ_GUARD, 1)
    assert.equal(report.byCode.toString, 1)
    assert.equal(report.recent.length, 2)
    assert.equal(JSON.stringify(report).includes('raw command'), false)
    assert.match(formatGuardAuditSummary(report), /Deny|deny=2|allow=1/u)
    const cli = runCli(['audit', 'summary', '--root', root, '--limit', '2', '--json'])
    assert.equal(cli, 0)
  })
})

describe('game check and provenance hardening', () => {
  it('reports remote imports in local script files and remote CSS dependencies', () => {
    const root = game()
    put(root, 'main.js', 'import x from "https://cdn.example.test/pkg.js"\nexport const value = x\n')
    put(root, 'index.html', '<!doctype html><link rel="stylesheet" href="style.css"><script type="module" src="main.js"></script>\n')
    put(root, 'style.css', '@import url("https://fonts.example.test/font.css");\nbody { background: url(https://cdn.example.test/bg.png); }\n')
    const report = checkGameDirectory(root)
    const offline = report.issues.filter((issue) => issue.code === 'OFFLINE001')
    assert.ok(offline.some((issue) => issue.path === 'main.js' && issue.severity === 'error'))
    assert.equal(offline.filter((issue) => issue.path === 'style.css').length, 2)
    assert.equal(report.ok, false)
  })

  it('reports scan truncation instead of returning a false OK', () => {
    const root = temporary.temp('dsh-game-scan-cap-')
    put(root, 'index.html', `<!doctype html><script>window.__omGame = { runSelfTests() { return [] } }</script>\n`)
    put(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    for (let index = 0; index < 5001; index += 1) {
      put(root, `aaa-${String(index).padStart(4, '0')}.txt`, '')
    }
    put(root, 'zz.js', 'import x from "https://cdn.example.test/pkg.js"\n')
    const report = checkGameDirectory(root)
    assert.equal(report.scanComplete, false)
    assert.equal(report.ok, false)
    assert.ok(report.issues.some((issue) => issue.code === 'SCAN001' && issue.severity === 'error'))
    assert.equal(report.issues.some((issue) => issue.code === 'GAME001'), false)
  })

  it('reports skipped oversized text files as incomplete scans', () => {
    const root = game()
    put(root, 'huge.js', `// ${'x'.repeat(600 * 1024)}\n`)
    const report = checkGameDirectory(root)
    assert.equal(report.skippedFiles, 1)
    assert.equal(report.scanComplete, false)
    assert.ok(report.issues.some((issue) => issue.code === 'SCAN001' && issue.message.includes('huge.js')))
  })

  it('does not treat HTML-like text inside inline scripts as document tags', () => {
    const root = game()
    put(root, 'index.html', [
      '<!doctype html>',
      `<script>const tpl = \`<img src="assets/missing.png">\`; window.__omGame = { runSelfTests() { return [] } }</script>`,
    ].join('\n'))
    const report = checkGameDirectory(root)
    assert.deepEqual(report.issues.filter((issue) => issue.code === 'ASSET001'), [])
  })

  it('rejects unsupported provenance schema, algorithm, duplicates and malformed entries', () => {
    const root = game()
    writeGameProvenance(root, { write: true })
    const original = JSON.parse(readFileSync(join(root, 'provenance.json'), 'utf8')) as Record<string, unknown>
    for (const [label, mutate] of [
      ['schema', (value: Record<string, unknown>) => { value.schema = 'evil/999' }],
      ['algorithm', (value: Record<string, unknown>) => { value.algorithm = 'md5' }],
      ['duplicate', (value: Record<string, unknown>) => { const files = value.files as unknown[]; files.push(files[0]) }],
      ['malformed', (value: Record<string, unknown>) => { const files = value.files as Array<Record<string, unknown>>; const first = files[0] as Record<string, unknown>; first.sha256 = 'nope' }],
    ] as Array<[string, (value: Record<string, unknown>) => void]>) {
      const next = structuredClone(original)
      mutate(next)
      writeFileSync(join(root, 'provenance.json'), JSON.stringify(next))
      const report = writeGameProvenance(root)
      assert.equal(report.ok, false, label)
      assert.ok(report.issues.some((issue) => issue.code === 'PROV001'), label)
    }
  })
})

describe('skill provider symlink containment', () => {
  it('ignores a SKILL.md symlink that points outside the skills root', async () => {
    const root = temporary.temp('dsh-provider-symlink-')
    const skills = join(root, 'studio', 'skills')
    mkdirSync(join(skills, 'alpha'), { recursive: true })
    const outside = temporary.temp('dsh-provider-outside-')
    const secret = put(outside, 'SKILL.md', '---\nname: alpha\ndescription: Outside\n---\nOutside body\n')
    symlinkSync(secret, join(skills, 'alpha', 'SKILL.md'))
    const provider = createStudioSkillProvider({ skillsDir: skills, packageRoot: root })
    const listed = await provider.list({})
    assert.equal(isReadonlyArray(listed), false)
    if (isReadonlyArray(listed)) return
    assert.equal(listed.candidates.some((candidate) => candidate.name === 'alpha'), false)
    const fake = {
      name: 'alpha', description: 'x', source: 'custom', provider: provider.name, rank: 1,
      invocation: { modelInvocable: true, userInvocable: true },
      locator: { directory: join(skills, 'alpha'), path: join(skills, 'alpha', 'SKILL.md') },
    }
    assert.equal(await provider.get(fake, {}), undefined)
  })
})
