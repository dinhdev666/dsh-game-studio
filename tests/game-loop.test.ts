import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { useTemporaryDirectories } from './helpers.js'

const SCRIPT = fileURLToPath(new URL('../scripts/authored/game-loop.mjs', import.meta.url))
const CHECKS = ['--play', 'Reached the dock', '--replay', 'Two clean starts',
  '--presentation', 'Inspected phone HUD', '--challenge', 'Night route', '--health', 'No console errors']
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3])
const temporary = useTemporaryDirectories()

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function entryNames(journal: string): string[] {
  return readdirSync(journal).filter((name) => name.endsWith('.json')).sort()
}

function makeHarness() {
  const root = temporary.temp('game-loop-')
  type Options = { code?: number; cwd?: string }
  function split(parts: Array<string | Options | string[]>): { args: string[]; options: Options } {
    const args: string[] = []
    let options: Options = {}
    for (const part of parts) {
      if (typeof part === 'string') args.push(part)
      else if (Array.isArray(part)) args.push(...part)
      else options = { ...options, ...part }
    }
    return { args, options }
  }
  return {
    root,
    journal: join(root, 'test run') as string | null,
    runTool(action: string, args: string[] = [], options: Options = {}) {
      const code = options.code ?? 0
      const journalArgs = this.journal === null ? [] : [this.journal]
      const result = spawnSync(process.execPath, [SCRIPT, action, ...journalArgs, ...args], {
        cwd: options.cwd ?? root, encoding: 'utf8', timeout: 15000,
      })
      assert.equal(result.status, code, result.stderr + result.stdout)
      if (code === 0) return JSON.parse(result.stdout)
      assert.equal(result.stdout, '')
      assert.match(result.stderr, /^game-loop: .+/m)
      return result.stderr
    },
    start(...parts: Array<string | Options | string[]>): any {
      const { args, options } = split(parts)
      return this.runTool('start', ['--brief', 'Deliver the mail', '--evidence', 'Opened dock', ...args], options)
    },
    record(action: string, ...parts: Array<string | Options | string[]>): any {
      const { args, options } = split(parts)
      return this.runTool(action, ['--change', 'Shift HUD', '--evidence', 'Replayed route', '--next', 'First tap', ...args], options)
    },
  }
}

describe('Game Loop journal helper', () => {
  it('ships an executable Node script with a shebang', () => {
    assert.ok(readFileSync(SCRIPT, 'utf8').startsWith('#!/usr/bin/env node\n'))
    assert.notEqual(lstatSync(SCRIPT).mode & 0o111, 0)
  })

  it('resumes after kept and discarded builds and finishes', () => {
    const h = makeHarness()
    assert.equal(h.start().remaining, 8)
    h.record('keep')
    h.record('discard')
    const latest = h.record('discard')
    assert.deepEqual(h.runTool('status'), latest)
    assert.equal(latest.phase, 'rethink')
    assert.equal(latest.best_pass, 1)
    assert.equal(latest.last_decision, 'discard')
    assert.equal(latest.last_change, 'Shift HUD')
    assert.equal(latest.last_evidence, 'Replayed route')
    assert.equal(latest.next, 'First tap')
    assert.equal(latest.remaining, 5)
    assert.equal(latest.passes, 3)
    assert.equal(latest.verification, null)
    assert.equal(h.record('keep').phase, 'improve')
    h.runTool('finish', CHECKS.slice(0, -2), { code: 2 })
    const closed = h.runTool('finish', CHECKS)
    assert.equal(closed.phase, 'finished')
    assert.equal(closed.verification.play, 'Reached the dock')
    assert.equal(closed.verification.health, 'No console errors')
    assert.equal(closed.next, null)
    h.record('keep', [], { code: 2 })
    h.runTool('finish', CHECKS, { code: 2 })
    assert.deepEqual(h.runTool('status'), closed)
  })

  it('prints pretty JSON on stdout', () => {
    const h = makeHarness()
    h.start()
    const raw = spawnSync(process.execPath, [SCRIPT, 'status', h.journal as string], { cwd: h.root, encoding: 'utf8' })
    assert.equal(raw.status, 0)
    assert.match(raw.stdout, /^\{\n  "brief": "Deliver the mail",/m)
    assert.ok(raw.stdout.endsWith('\n}\n'))
  })

  it('defaults to arcade and honors every effort preset', () => {
    const h = makeHarness()
    const initial = h.start()
    assert.equal(initial.effort, 'arcade')
    assert.equal(initial.remaining, 8)
    assert.equal(initial.phase, 'improve')
    for (const [name, cap] of [['quick', 3], ['arcade', 8], ['overdrive', 16], ['insane', 32], ['ultra', null]] as const) {
      h.journal = join(h.root, name)
      const state = h.start('--effort', name)
      assert.equal(state.effort, name)
      assert.equal(state.remaining, cap)
      assert.equal(state.phase, 'improve')
    }
    h.journal = join(h.root, 'equals form')
    assert.equal(h.start('--effort=quick').remaining, 3)
    const baseline = JSON.parse(readFileSync(join(h.journal, '000000.json'), 'utf8'))
    assert.equal(baseline.schema, 'game-loop/1')
    assert.equal(baseline.limit, 3)
  })

  it('lets explicit passes override effort and counts discards', () => {
    const h = makeHarness()
    const state = h.start('--passes', '1', '--effort', 'ultra')
    assert.equal(state.remaining, 1)
    const result = h.record('discard')
    assert.equal(result.phase, 'review')
    assert.equal(result.best_pass, 0)
    assert.equal(result.remaining, 0)
    assert.equal(result.next, 'Verify the best build and report any remaining gaps')
    h.record('keep', [], { code: 2 })
    assert.equal(h.runTool('finish', CHECKS).phase, 'finished')
  })

  it('keeps an ISO UTC deadline across processes and allows final review after expiry', () => {
    const h = makeHarness()
    const before = Date.now()
    const initial = h.start('--effort', 'ultra', '--hours', '48')
    assert.match(initial.until, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?\+00:00$/)
    const delta = Date.parse(initial.until) - before
    assert.ok(delta > 47.9 * 3600_000 && delta < 48.1 * 3600_000, String(delta))
    assert.equal(h.runTool('status').until, initial.until)
    const first = join(h.journal as string, '000000.json')
    const event = JSON.parse(readFileSync(first, 'utf8'))
    event.until = '2000-01-01T00:00:00+00:00'
    writeFileSync(first, JSON.stringify(event))
    assert.equal(h.runTool('status').phase, 'review')
    h.record('keep', [], { code: 2 })
    assert.equal(h.runTool('finish', CHECKS).phase, 'finished')
  })

  it('leaves no journal or pointer after an invalid start', () => {
    const h = makeHarness()
    for (const args of [['--passes', '-2'], ['--hours', 'nan'], ['--hours', '0'], ['--hours', 'inf'],
      ['--effort', 'extreme'], ['--brief', ' '], ['--snapshot']]) {
      const error = h.start(args, { code: 2 })
      assert.match(error, /^game-loop: /)
      assert.equal(existsSync(h.journal as string), false, args.join(' '))
      assert.equal(existsSync(join(h.root, '.game-loop')), false, args.join(' '))
    }
  })

  it('reports bad command lines and missing flags with exit 2', () => {
    const h = makeHarness()
    h.start()
    const cases: Array<[string, string[]]> = [
      ['start', ['--evidence', 'x']],
      ['keep', ['--change', 'x']],
      ['finish', ['--play', 'x']],
      ['export', []],
      ['status', ['--bogus']],
      ['destroy', []],
      ['start', ['--passes', 'abc']],
      ['start', ['--hours', 'abc']],
    ]
    for (const [action, args] of cases) {
      const journalArgs = action === 'start' ? [join(h.root, 'other')] : []
      const result = spawnSync(process.execPath, [SCRIPT, action, ...journalArgs, ...args], { cwd: h.root, encoding: 'utf8' })
      assert.equal(result.status, 2, action + ' ' + args.join(' '))
      assert.match(result.stderr, /^game-loop: .+/m)
    }
    const none = spawnSync(process.execPath, [SCRIPT], { cwd: h.root, encoding: 'utf8' })
    assert.equal(none.status, 2)
    assert.match(none.stderr, /^game-loop: /)
  })

  it('finds a journal kept elsewhere from the game folder pointer', () => {
    const h = makeHarness()
    const game = join(h.root, 'ice game')
    mkdirSync(game)
    const hasGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0
    if (hasGit) spawnSync('git', ['init', '-q'], { cwd: game, encoding: 'utf8' })
    const scratch = join(h.root, 'scratch')
    mkdirSync(scratch)
    h.journal = join(scratch, 'ice-01')
    writeFileSync(join(game, 'index.html'), 'day one')
    const dayOne = h.start(['--effort', 'overdrive', '--artifact', 'index.html'], { cwd: game })
    h.record('keep', ['--artifact', 'index.html'], { cwd: game })
    const pointer = join(game, '.game-loop', 'journal')
    const gitignore = join(game, '.game-loop', '.gitignore')
    assert.equal(readFileSync(pointer, 'utf8'), dayOne.journal + '\n')
    assert.equal(dayOne.journal, realpathSync(h.journal))
    assert.match(readFileSync(gitignore, 'utf8'), /^#.*\n\*\n$/)
    if (hasGit) {
      const listed = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: game, encoding: 'utf8' })
      assert.deepEqual(listed.stdout.trim().split(/\s+/), ['??', 'index.html'])
    }
    const saved = h.journal
    h.journal = null
    const resumed = h.runTool('status', ['--artifact', 'index.html'], { cwd: game })
    assert.deepEqual([resumed.effort, resumed.passes, resumed.remaining], ['overdrive', 1, 15])
    assert.equal(resumed.journal, realpathSync(saved as string))
    const elsewhere = join(h.root, 'other game')
    mkdirSync(elsewhere)
    assert.match(h.runTool('status', [], { cwd: elsewhere, code: 2 }), /pass the journal path/)
    writeFileSync(pointer, 'relative/run\n')
    assert.match(h.runTool('status', [], { cwd: game, code: 2 }), /absolute journal path/)
    h.journal = join(scratch, 'ice-02')
    h.start(['--passes', '2', '--artifact', 'index.html'], { cwd: game })
    h.journal = null
    assert.equal(h.runTool('status', [], { cwd: game }).remaining, 2)
  })

  it('compares earlier snapshots after delivery without changing the budget', () => {
    const h = makeHarness()
    const game = join(h.root, 'build.html')
    writeFileSync(game, 'first')
    h.start('--snapshot', '--artifact', game, '--effort', 'ultra')
    writeFileSync(game, 'second')
    h.record('keep', '--artifact', game)
    h.record('discard', '--artifact', game)
    writeFileSync(game, 'current')
    h.record('keep', '--artifact', game)
    const closed = h.runTool('finish', ['--artifact', game, ...CHECKS])
    assert.equal('history' in closed, false)
    const state = h.runTool('status', ['--history'])
    assert.deepEqual(state.history.map((e: any) => e.decision), ['start', 'keep', 'discard', 'keep'])
    assert.equal(state.history[0].change, null)
    for (const [i, contents] of [[0, 'first'], [1, 'second'], [3, 'current']] as const) {
      const dest = join(h.root, `compare-${i}.html`)
      const result = h.runTool('export', ['--pass', String(i), '--out', dest])
      assert.equal(result.exported_pass, i)
      assert.equal(result.exported_sha256, sha256(contents))
      assert.equal(result.exported, realpathSync(dest))
      assert.equal(readFileSync(dest, 'utf8'), contents)
    }
    for (const i of [-1, 2, 4, 5]) {
      const dest = join(h.root, `invalid-${i}.html`)
      h.runTool('export', ['--pass', String(i), '--out', dest], { code: 2 })
      assert.equal(existsSync(dest), false)
    }
    assert.deepEqual(h.runTool('status'), closed)
    assert.equal(readFileSync(game, 'utf8'), 'current')
  })

  it('recovers the best snapshot to a new file without overwriting newer work', () => {
    const h = makeHarness()
    const game = join(h.root, 'game.html')
    const recovered = join(h.root, 'recovered game.html')
    writeFileSync(game, 'baseline')
    const first = h.start('--snapshot', '--artifact', game, '--passes', '2')
    assert.equal(readFileSync(first.best_snapshot, 'utf8'), 'baseline')
    writeFileSync(game, 'improved')
    assert.match(h.record('keep', [], { code: 2 }), /snapshot runs need --artifact/)
    const saved = h.record('keep', '--artifact', game)
    assert.deepEqual(saved, h.runTool('status', ['--artifact', game]))
    writeFileSync(game, 'newer work from a collaborator')
    h.runTool('status', ['--artifact', game], { code: 2 })
    h.runTool('export', ['--out', game], { code: 2 })
    h.runTool('export', ['--out', join(h.journal as string, 'more.json')], { code: 2 })
    assert.equal(readFileSync(game, 'utf8'), 'newer work from a collaborator')
    assert.equal(readFileSync(first.best_snapshot, 'utf8'), 'baseline')
    const result = h.runTool('export', ['--out', recovered])
    assert.equal(result.exported, realpathSync(recovered))
    assert.equal(readFileSync(recovered, 'utf8'), 'improved')
    assert.deepEqual(h.runTool('status'), saved)
    h.record('discard', ['--artifact', game], { code: 2 })
    const last = h.record('discard', ['--artifact', recovered])
    assert.equal(last.phase, 'review')
    assert.equal(last.best_snapshot, saved.best_snapshot)
    assert.equal(last.best_pass, 1)
    h.runTool('finish', [...CHECKS, '--artifact', recovered])
    const retry = join(h.root, 'after finish.html')
    const reopened = h.runTool('export', ['--out', retry])
    assert.equal(reopened.phase, 'finished')
    assert.equal(readFileSync(retry, 'utf8'), 'improved')
  })

  it('keeps snapshots optional and never follows a path from saved notes', () => {
    const h = makeHarness()
    const game = join(h.root, 'game.html')
    writeFileSync(game, 'playable')
    const start = h.start('--artifact', game)
    assert.equal('best_snapshot' in start, false)
    assert.deepEqual(entryNames(h.journal as string).filter((n) => n.endsWith('.snapshot')), [])
    assert.match(h.runTool('export', ['--out', join(h.root, 'copy.html')], { code: 2 }), /no snapshot saved/)
    h.journal = join(h.root, 'snapshot run')
    const snapStart = h.start('--snapshot', '--artifact', game)
    h.record('keep', '--artifact', game)
    assert.equal(readdirSync(h.journal as string).filter((n) => n.endsWith('.snapshot')).length, 1)
    const first = join(h.journal as string, '000000.json')
    const event = JSON.parse(readFileSync(first, 'utf8'))
    const other = join(h.root, 'other.txt')
    writeFileSync(other, 'unrelated')
    event.artifact = other
    event.best_snapshot = other
    writeFileSync(first, JSON.stringify(event))
    const copy = join(h.root, 'verified.html')
    h.runTool('export', ['--out', copy])
    assert.equal(readFileSync(copy, 'utf8'), 'playable')
    writeFileSync(snapStart.best_snapshot, 'damaged')
    h.runTool('status', [], { code: 2 })
    h.runTool('export', ['--out', join(h.root, 'bad.html')], { code: 2 })
    assert.equal(existsSync(join(h.root, 'bad.html')), false)
    h.runTool('finish', [...CHECKS, '--artifact', game], { code: 2 })
    assert.equal(readFileSync(snapStart.best_snapshot, 'utf8'), 'damaged')
  })

  it('never replaces an existing folder or silently skips journal damage', () => {
    const h = makeHarness()
    h.start()
    const first = join(h.journal as string, '000000.json')
    const before = readFileSync(first)
    h.start([], { code: 2 })
    assert.deepEqual(readFileSync(first), before)
    h.record('keep')
    const step = join(h.journal as string, '000001.json')
    renameSync(step, join(h.journal as string, '000002.json'))
    h.runTool('status', [], { code: 2 })
    writeFileSync(step, 'not complete')
    h.record('discard', [], { code: 2 })
    assert.equal(readFileSync(step, 'utf8'), 'not complete')
    assert.deepEqual(readFileSync(first), before)
  })

  it('checks the retained artifact on resume without rewriting the game', () => {
    const h = makeHarness()
    const game = join(h.root, 'playable game.zip')
    writeFileSync(game, 'version one')
    const state = h.start('--artifact', game)
    for (const action of ['discard', 'keep']) {
      assert.match(h.record(action, [], { code: 2 }), /--artifact/)
    }
    assert.match(h.runTool('finish', CHECKS, { code: 2 }), /--artifact/)
    assert.equal(state.best_sha256, sha256('version one'))
    assert.deepEqual(h.runTool('status', ['--artifact', game]), state)
    writeFileSync(game, 'new edit')
    h.runTool('status', ['--artifact', game], { code: 2 })
    h.record('discard', ['--artifact', game], { code: 2 })
    h.runTool('finish', [...CHECKS, '--artifact', game], { code: 2 })
    assert.equal(readFileSync(game, 'utf8'), 'new edit')
    assert.deepEqual(h.runTool('status'), state)
    const updated = h.record('keep', '--artifact', game)
    assert.notEqual(updated.best_sha256, state.best_sha256)
    h.runTool('finish', [...CHECKS, '--artifact', game])
  })

  it('enforces the first fingerprint on a restored build', () => {
    const h = makeHarness()
    h.start()
    const game = join(h.root, 'recovered game.html')
    writeFileSync(game, 'restored build')
    const state = h.record('discard', '--artifact', game)
    assert.equal(state.best_pass, 0)
    assert.equal(state.best_artifact, realpathSync(game))
    assert.deepEqual(state, h.runTool('status', ['--artifact', game]))
    h.record('keep', [], { code: 2 })
    writeFileSync(game, 'newer edit')
    h.runTool('status', ['--artifact', game], { code: 2 })
    h.runTool('finish', [...CHECKS, '--artifact', game], { code: 2 })
    assert.deepEqual(h.runTool('status'), state)
  })

  it('imports only fresh passing web reports with local PNG and WebM signatures', () => {
    const h = makeHarness()
    h.start()
    const path = join(h.root, 'report.json')
    const report: Record<string, any> = { schema: 'web-game-playtest/1', passed: true, errors: [],
      runId: '3e41a515-8d00-4f19-9e34-48f50b28bee9', completed: 5, captures: ['saved.png'] }
    for (const bad of [{ passed: false }, { errors: ['404'] }, { captures: ['../saved.png'] },
      { captures: [] }, { completed: 0 }, {}, { completed: '3' }, { completed: 2, runId: 'short' },
      { schema: 'web-game-playtest/2' }, { runId: '3e41a515-8d00-4f19-9e34-48f50b28beeZ' }]) {
      writeFileSync(path, JSON.stringify({ ...report, ...bad }))
      h.record('keep', ['--web-report', path], { code: 2 })
    }
    assert.equal(h.runTool('status').passes, 0)
    writeFileSync(join(h.root, 'saved.png'), PNG)
    const game = join(h.root, 'my game.html')
    writeFileSync(game, 'this is the retained game')
    report.sha256 = sha256('this is the retained game')
    const recording = join(h.root, 'replay.webm')
    for (const name of ['../replay.webm', 'replay.webm']) {
      writeFileSync(path, JSON.stringify({ ...report, video: name }))
      h.record('keep', ['--web-report', path], { code: 2 })
    }
    writeFileSync(recording, 'empty')
    h.record('keep', ['--web-report', path], { code: 2 })
    writeFileSync(recording, WEBM)
    report.video = 'replay.webm'
    writeFileSync(path, JSON.stringify(report))
    const other = join(h.root, 'another game.html')
    writeFileSync(other, 'different')
    h.record('keep', ['--web-report', path, '--artifact', other], { code: 2 })
    const saved = h.record('keep', ['--web-report', path])
    assert.equal(saved.last_report, realpathSync(path))
    assert.equal(saved.last_video, realpathSync(recording))
    assert.equal(saved.best_report, saved.last_report)
    assert.equal(saved.best_sha256, report.sha256)
    assert.equal(saved.best_artifact, null)
    assert.equal(h.runTool('status', ['--artifact', game]).best_sha256, report.sha256)
    const duplicate = h.record('discard', ['--web-report', path], { code: 2 })
    assert.match(duplicate, /already been used/)
    h.runTool('finish', [...CHECKS, '--web-report', path], { code: 2 })
    assert.equal(h.runTool('status').passes, 1)
  })

  it('rejects oversized, non-object, linked and tampered web evidence', () => {
    const h = makeHarness()
    h.start()
    const path = join(h.root, 'report.json')
    writeFileSync(join(h.root, 'saved.png'), Buffer.concat([PNG, Buffer.from('pixels')]))
    const report: Record<string, any> = { schema: 'web-game-playtest/1', passed: true, errors: [],
      runId: '46c7948f-5974-491c-969f-451ea41c41dc', completed: 3, captures: ['saved.png'] }
    const run = (payload: Record<string, any>) => {
      writeFileSync(path, JSON.stringify(payload))
      return h.record('keep', ['--web-report', path], { code: 2 })
    }
    assert.match(run({ ...report, pad: 'x'.repeat(1_000_001) }), /up to 1 MB/)
    writeFileSync(path, '[1,2,3]')
    assert.match(h.record('keep', ['--web-report', path], { code: 2 }), /JSON object/)
    writeFileSync(path, JSON.stringify(report))
    writeFileSync(join(h.root, 'saved.png'), 'not a png')
    assert.match(run(report), /invalid PNG signature/)
    writeFileSync(join(h.root, 'saved.png'), PNG)
    symlinkSync(join(h.root, 'saved.png'), join(h.root, 'link.png'))
    assert.match(run({ ...report, captures: ['link.png'] }), /missing capture/)
    const bogus = join(h.root, 'bogus.json')
    writeFileSync(bogus, JSON.stringify(report))
    symlinkSync(bogus, join(h.root, 'report-link.json'))
    assert.match(h.record('keep', ['--web-report', join(h.root, 'report-link.json')], { code: 2 }), /regular JSON/)
    assert.equal(h.runTool('status').passes, 0)
  })

  it('does not let a new report inherit an unverified artifact path', () => {
    const h = makeHarness()
    const game = join(h.root, 'old.html')
    writeFileSync(game, 'old')
    h.start('--artifact', game)
    const path = join(h.root, 'report.json')
    writeFileSync(join(h.root, 'new.png'), PNG)
    const report = { schema: 'web-game-playtest/1', passed: true, errors: [],
      runId: '46c7948f-5974-491c-969f-451ea41c41dc', completed: 3, captures: ['new.png'], sha256: sha256('new') }
    writeFileSync(path, '\uFEFF' + JSON.stringify(report))
    const state = h.record('keep', ['--web-report', path])
    assert.equal(state.best_artifact, null)
    assert.equal(state.best_sha256, report.sha256)
  })

  it('refuses linked artifacts, linked journals, linked entries and oversized entries', () => {
    const h = makeHarness()
    const game = join(h.root, 'game.html')
    writeFileSync(game, 'playable')
    symlinkSync(game, join(h.root, 'link.html'))
    assert.match(h.start('--artifact', join(h.root, 'link.html'), { code: 2 }), /expected an artifact file/)
    assert.equal(existsSync(h.journal as string), false)
    h.start()
    const real = join(h.root, 'real-run')
    mkdirSync(real)
    writeFileSync(join(real, '000000.json'), readFileSync(join(h.journal as string, '000000.json')))
    const linkedRun = join(h.root, 'linked-run')
    symlinkSync(real, linkedRun)
    const raw = spawnSync(process.execPath, [SCRIPT, 'status', linkedRun], { cwd: h.root, encoding: 'utf8' })
    assert.equal(raw.status, 2)
    assert.match(raw.stderr, /expected a journal directory/)
    symlinkSync(join(h.journal as string, '000000.json'), join(h.journal as string, '000001.json'))
    assert.match(h.record('keep', [], { code: 2 }), /regular JSON/)
    rmSync(join(h.journal as string, '000001.json'))
    writeFileSync(join(h.journal as string, '000001.json'), '{"pad":"' + 'x'.repeat(1_000_001) + '"}')
    assert.match(h.record('keep', [], { code: 2 }), /up to 1 MB/)
    assert.deepEqual(entryNames(h.journal as string), ['000000.json', '000001.json'])
    assert.match(readFileSync(join(h.journal as string, '000001.json'), 'utf8'), /^\{"pad":/)
  })

  it('refuses to follow links or oversized data for the pointer and snapshots', () => {
    const h = makeHarness()
    const game = join(h.root, 'game')
    mkdirSync(game)
    const target = join(h.root, 'target')
    mkdirSync(target)
    symlinkSync(target, join(game, '.game-loop'))
    h.journal = join(h.root, 'run')
    const result = spawnSync(process.execPath, [SCRIPT, 'start', h.journal, '--brief', 'Deliver the mail',
      '--evidence', 'Opened dock'], { cwd: game, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stderr, /journal kept, but refusing to follow a link at \.game-loop\/journal/)
    assert.equal(JSON.parse(result.stdout).journal, realpathSync(h.journal))
    assert.deepEqual(readdirSync(target), [])
    const folder = join(game, '.game-loop')
    rmSync(folder)
    mkdirSync(folder)
    symlinkSync(join(h.root, 'elsewhere'), join(folder, 'journal'))
    h.journal = null
    assert.match(h.runTool('status', [], { cwd: game, code: 2 }), /no \.game-loop\/journal here/)
    rmSync(join(folder, 'journal'))
    writeFileSync(join(folder, 'journal'), join(h.root, 'run') + '\n' + ' '.repeat(4096))
    assert.match(h.runTool('status', [], { cwd: game, code: 2 }), /no \.game-loop\/journal here/)
    h.journal = join(h.root, 'snap run')
    const artifact = join(h.root, 'snap.html')
    writeFileSync(artifact, 'snap')
    const started = h.start('--snapshot', '--artifact', artifact)
    const snapshot = started.best_snapshot as string
    rmSync(snapshot)
    symlinkSync(artifact, snapshot)
    const linked = h.runTool('status', [], { code: 2 })
    assert.match(linked, /expected an artifact file|snapshot does not match/)
  })

  it('exports exclusively, including through symlinked destinations', () => {
    const h = makeHarness()
    const game = join(h.root, 'game.html')
    writeFileSync(game, 'playable')
    h.start('--snapshot', '--artifact', game)
    const existing = join(h.root, 'existing.html')
    writeFileSync(existing, 'newer edits')
    assert.match(h.runTool('export', ['--out', existing], { code: 2 }), /EEXIST|exists/i)
    assert.equal(readFileSync(existing, 'utf8'), 'newer edits')
    const shortcut = join(h.root, 'shortcut')
    symlinkSync(h.journal as string, shortcut)
    assert.match(h.runTool('export', ['--out', join(shortcut, 'escaped.html')], { code: 2 }), /outside the journal/)
    assert.equal(existsSync(join(h.journal as string, 'escaped.html')), false)
  })

  it('uses exclusive entry creation when keeps race', async () => {
    const h = makeHarness()
    h.start()
    const journal = h.journal as string
    const children = [0, 1, 2].map((i) => new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [SCRIPT, 'keep', journal, '--change', `Race ${i}`,
        '--evidence', 'Replayed route', '--next', 'First tap'], { cwd: h.root })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk) => { stdout += String(chunk) })
      child.stderr.on('data', (chunk) => { stderr += String(chunk) })
      child.on('close', (status) => resolve({ status, stdout, stderr }))
    }))
    const results = await Promise.all(children)
    const winners = results.filter((r) => r.status === 0)
    for (const r of results) {
      assert.ok(r.status === 0 || r.status === 2, r.stderr || r.stdout)
      if (r.status === 2) assert.match(r.stderr, /^game-loop: /)
    }
    assert.ok(winners.length >= 1)
    const names = entryNames(journal)
    assert.deepEqual(names, Array.from({ length: winners.length + 1 }, (_, i) => `${String(i).padStart(6, '0')}.json`))
    const entries = names.map((name) => JSON.parse(readFileSync(join(journal, name), 'utf8')))
    const changes = entries.slice(1).map((entry) => entry.change).sort()
    assert.deepEqual(changes, winners.map((w) => (JSON.parse(w.stdout) as any).last_change).sort())
    assert.equal(new Set(changes).size, changes.length)
    const status = h.runTool('status')
    assert.equal(status.passes, winners.length)
    assert.equal(status.remaining, 8 - winners.length)
  })
})
