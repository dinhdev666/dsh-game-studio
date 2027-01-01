#!/usr/bin/env node
// Keep a Game Loop journal and optional single-file snapshots. Never overwrite game files.
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, realpathSync, statSync, writeFileSync, writeSync } from 'node:fs'
import path from 'node:path'

const PRESETS = { quick: 3, arcade: 8, overdrive: 16, insane: 32, ultra: null }
const CHECKS = ['play', 'replay', 'presentation', 'challenge', 'health']
const POINTER = '.game-loop/journal'
const FOLDER = '.game-loop'
const ACTIONS = ['start', 'keep', 'discard', 'status', 'export', 'finish']
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3])
const HEX64 = /^[0-9a-f]{64}$/
const DETAILS = `passes:
  start sets the cap with --effort or --passes. Each keep or discard uses one pass.
  status, export and finish do not. After the cap or deadline the phase is review.

resume:
  start writes the journal's absolute path to .game-loop/journal in the current folder,
  so run it from the game's folder. The .game-loop folder ignores itself in Git. Leave it
  out of shipped builds. In a new chat, status without a directory reads that file.

--artifact:
  Saves the file's SHA-256 and path. Once a run tracks a file, every later keep, discard
  and finish needs --artifact or an offline --web-report. discard, finish and
  status --artifact stop on a file that differs from the best build without editing
  either file. Inspect what changed, especially new user work, before replaying. The
  hash confirms file identity only. It cannot prove a win.

--web-report:
  Use a new passing web-game-playtest run of the retained build. The helper checks the
  result, refuses a run ID it has already recorded and checks the local PNG signatures,
  plus the WebM one if video was recorded. It cannot judge the pixels or know whether
  notes are true. An offline report supplies the artifact hash. If you also give
  --artifact, the hashes must match. Keep report files out of the journal folder itself.

export:
  Checks the snapshot against its saved SHA-256 and refuses existing destinations. It
  does not spend a pass or reopen a finished run. exported_sha256 names the exported
  copy. best_sha256 still names the latest kept build. Trust the project's source before
  running recovered code.

exit codes:
  0 records or shows progress. 2 means invalid input or evidence, a closed journal or no
  passes left. Entries are never replaced. For a damaged entry, keep the folder, inspect
  the last complete entry and start a new journal with the remaining passes.

The helper never runs a model, calls a network service or reverts edits.`

function fail(message) {
  throw new Error(message)
}

function note(value) {
  if (typeof value !== 'string' || !value.trim()) fail('expected a nonempty note')
  return value.trim()
}

function lstatOrNull(target) {
  try { return lstatSync(target) } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error }
}
function isSymlink(target) { return lstatOrNull(target)?.isSymbolicLink() ?? false }
function isFile(target) { try { return statSync(target).isFile() } catch { return false } }
function isDir(target) { try { return statSync(target).isDirectory() } catch { return false } }

// Resolve existing paths through links, like Path.resolve(), without requiring the tail to exist.
function resolveLoose(target) {
  const absolute = path.resolve(target)
  let current = absolute
  const tail = []
  for (;;) {
    try { const real = realpathSync(current); return tail.length ? path.join(real, ...tail) : real } catch {}
    const parent = path.dirname(current)
    if (parent === current) return absolute
    tail.unshift(path.basename(current))
    current = parent
  }
}

function isInside(child, parent) {
  const rel = path.relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))
}

function fileHash(target) {
  if (isSymlink(target) || !isFile(target)) fail(`expected an artifact file: ${target}`)
  const digest = createHash('sha256')
  const fd = openSync(target, 'r')
  const buffer = Buffer.alloc(1024 * 1024)
  try {
    for (;;) {
      const count = readSync(fd, buffer, 0, buffer.length, null)
      if (!count) break
      digest.update(buffer.subarray(0, count))
    }
  } finally { closeSync(fd) }
  return digest.digest('hex')
}

// Only create new files. Detect changes between inspecting a file and copying it.
function copyNew(source, destination, expected) {
  if (isSymlink(source) || !isFile(source)) fail(`expected a regular file: ${source}`)
  const digest = createHash('sha256')
  const input = openSync(source, 'r')
  let output
  try {
    output = openSync(destination, 'wx')
    const buffer = Buffer.alloc(1024 * 1024)
    for (;;) {
      const count = readSync(input, buffer, 0, buffer.length, null)
      if (!count) break
      digest.update(buffer.subarray(0, count))
      let offset = 0
      while (offset < count) offset += writeSync(output, buffer, offset, count - offset)
    }
  } finally {
    closeSync(input)
    if (output !== undefined) closeSync(output)
  }
  if (digest.digest('hex') !== expected) fail(`source changed during copy, do not use the incomplete copy at ${destination}`)
}

function snapshotPath(directory, digest) {
  if (typeof digest !== 'string' || !HEX64.test(digest)) fail('snapshots need a fingerprinted file')
  return path.join(directory, `${digest}.snapshot`)
}

function verifySnapshot(directory, digest) {
  const target = snapshotPath(directory, digest)
  if (fileHash(target) !== digest) fail('snapshot does not match the retained build, inspect the journal')
  return target
}

function readObject(target) {
  if (isSymlink(target) || !isFile(target) || statSync(target).size > 1_000_000) {
    fail(`expected a regular JSON file up to 1 MB: ${target}`)
  }
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(target)) } catch { fail(`invalid UTF-8 in ${target}`) }
  let value
  try { value = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text) } catch { fail(`invalid JSON in ${target}`) }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`expected a JSON object: ${target}`)
  return value
}

function signatureMatches(target, signature) {
  const fd = openSync(target, 'r')
  const buffer = Buffer.alloc(signature.length)
  let count
  try { count = readSync(fd, buffer, 0, buffer.length, null) } finally { closeSync(fd) }
  return count === signature.length && buffer.equals(signature)
}

// Only import a completed, passing web-game-playtest run with local captures.
function webEvidence(target) {
  const report = readObject(target)
  const captures = report.captures
  const runId = report.runId
  if (report.schema !== 'web-game-playtest/1' || report.passed !== true
    || !Array.isArray(report.errors) || report.errors.length !== 0
    || !Array.isArray(captures) || captures.length === 0
    || typeof runId !== 'string' || !/^[a-f0-9-]{36}$/.test(runId)
    || typeof report.completed !== 'number' || !Number.isInteger(report.completed) || report.completed < 3) {
    fail(`expected a passing web-game-playtest report: ${target}`)
  }
  const folder = path.dirname(target)
  const result = { run_id: runId, report: resolveLoose(target), captures }
  for (const name of captures) {
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,62}\.png$/.test(name)) fail('invalid capture name')
    const image = path.join(folder, name)
    if (isSymlink(image) || !isFile(image)) fail(`missing capture: ${image}`)
    if (!signatureMatches(image, PNG)) fail(`invalid PNG signature: ${image}`)
  }
  if (Object.hasOwn(report, 'video')) {
    const video = path.join(folder, 'replay.webm')
    if (report.video !== 'replay.webm' || isSymlink(video) || !isFile(video)) fail('expected the local replay.webm recording')
    if (!signatureMatches(video, WEBM)) fail('invalid WebM signature')
    result.video = resolveLoose(video)
  }
  if (Object.hasOwn(report, 'sha256')) {
    if (typeof report.sha256 !== 'string' || !HEX64.test(report.sha256)) fail('invalid artifact SHA-256')
    result.sha256 = report.sha256
  }
  return result
}

function parseDeadline(value) {
  if (typeof value !== 'string') fail('invalid Game Loop journal')
  const normalized = value.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2')
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(normalized)) fail('invalid Game Loop journal')
  const ms = Date.parse(normalized)
  if (!Number.isFinite(ms)) fail('invalid Game Loop journal')
  return ms
}

function summarize(events) {
  if (!events.length) fail('journal missing, use start with a new directory')
  const baseline = events[0]
  const limit = baseline.limit
  if (baseline.schema !== 'game-loop/1' || baseline.action !== 'start'
    || typeof baseline.effort !== 'string' || !Object.hasOwn(PRESETS, baseline.effort)
    || limit === undefined || (limit === null && baseline.effort !== 'ultra')
    || (limit !== null && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1))) {
    fail('invalid Game Loop journal')
  }
  const deadline = Object.hasOwn(baseline, 'until') ? parseDeadline(baseline.until) : null
  const expired = deadline !== null && Date.now() >= deadline
  let best = 0, attempts = 0, rejected = 0
  let retainedHash = null, retainedPath = null
  let finished = false
  const seen = new Set()
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (finished) fail('journal already finished')
    if (Object.hasOwn(event, 'sha256') && (typeof event.sha256 !== 'string' || !HEX64.test(event.sha256))) fail('invalid artifact SHA-256')
    // Once a run tracks the artifact, omitting the flag must not silently drop the check.
    if (retainedHash) {
      if (!Object.hasOwn(event, 'sha256')) fail('supply --artifact or an offline --web-report for this fingerprinted run')
      if ((event.action === 'finish' || event.action === 'discard') && event.sha256 !== retainedHash) {
        fail('artifact differs from the best build, check the retained file')
      }
    }
    // A restored build may be fingerprinted for the first time after a discard.
    // Never carry a file location over to different bytes on a report-only keep.
    if ((event.sha256 ?? null) !== retainedHash) retainedPath = null
    retainedHash = event.sha256 ?? null
    retainedPath = Object.hasOwn(event, 'artifact') ? event.artifact : retainedPath
    if (Object.hasOwn(event, 'web')) {
      const runId = event.web?.run_id
      if (seen.has(runId)) fail('run the playtest again, this report has already been used')
      seen.add(runId)
    }
    if (index === 0) {
      note(event.brief)
      note(event.evidence)
      continue
    }
    if (event.action === 'finish') {
      for (const key of CHECKS) note(event[key])
      finished = true
      continue
    }
    if (event.action !== 'keep' && event.action !== 'discard') fail('unknown journal action')
    attempts += 1
    if (limit !== null && attempts > limit) fail('pass limit reached, verify the best build')
    for (const key of ['change', 'evidence', 'next']) note(event[key])
    if (event.action === 'keep') { best = index; rejected = 0 } else rejected += 1
  }
  const left = limit !== null ? limit - attempts : null
  const phase = finished ? 'finished' : expired || left === 0 ? 'review' : rejected >= 2 ? 'rethink' : 'improve'
  const last = events[events.length - 1]
  let nextTest = Object.hasOwn(last, 'next') ? last.next : 'Play the baseline and choose the weakest part'
  if (phase === 'review') nextTest = 'Verify the best build and report any remaining gaps'
  return {
    brief: baseline.brief, effort: baseline.effort, phase,
    passes: attempts, remaining: left, until: baseline.until ?? null,
    best_pass: best, best_evidence: events[best].evidence,
    best_change: events[best].change ?? null,
    best_report: events[best].web?.report ?? null,
    best_sha256: retainedHash, best_artifact: retainedPath,
    last_report: last.web?.report ?? null,
    last_video: last.web?.video ?? null,
    last_change: last.change ?? null,
    last_decision: last.action,
    last_evidence: last.evidence ?? null,
    verification: finished ? Object.fromEntries(CHECKS.map((key) => [key, last[key]])) : null,
    next: finished ? null : nextTest,
  }
}

// Leave the journal location in the game's folder for the next chat.
function writePointer(directory) {
  if (isSymlink(FOLDER) || isSymlink(POINTER)) fail(`refusing to follow a link at ${POINTER}`)
  try { mkdirSync(FOLDER) } catch (error) { if (error.code !== 'EEXIST' || !isDir(FOLDER)) throw error }
  const ignore = path.join(FOLDER, '.gitignore')
  // Ignores itself and the pointer, so the user's .gitignore stays untouched.
  if (!isSymlink(ignore) && !existsSync(ignore)) {
    writeFileSync(ignore, '# Game Loop journal location, local to this machine.\n*\n', 'utf8')
  }
  writeFileSync(POINTER, `${resolveLoose(directory)}\n`, 'utf8')
}

function readPointer() {
  if (isSymlink(POINTER) || !isFile(POINTER) || statSync(POINTER).size > 4096) {
    fail(`no ${POINTER} here, run from the game's folder or pass the journal path`)
  }
  const directory = readFileSync(POINTER, 'utf8').trim()
  if (!path.isAbsolute(directory)) fail(`expected an absolute journal path in ${POINTER}`)
  return directory
}

function journal(directory) {
  if (isSymlink(directory) || !isDir(directory)) fail(`expected a journal directory: ${directory}`)
  const entries = readdirSync(directory).filter((name) => name.endsWith('.json'))
    .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
  return entries.map((name, index) => {
    if (name !== `${String(index).padStart(6, '0')}.json`) fail(`unexpected journal entry or gap at ${name}`)
    return readObject(path.join(directory, name))
  })
}

function noteType(name, raw) {
  try { return note(raw) } catch { fail(`argument ${name}: expected a nonempty note`) }
}

function parse(argv) {
  if (argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(`usage: game-loop.mjs <action> [directory] [options]\n\nactions: ${ACTIONS.join(', ')}\n\n${DETAILS}\n`)
    return null
  }
  if (!argv.length) fail('the following arguments are required: action')
  const action = argv[0]
  if (!ACTIONS.includes(action)) fail(`invalid choice: '${action}' (choose from ${ACTIONS.map((a) => `'${a}'`).join(', ')})`)
  const flags = new Map()
  const add = (name, spec) => flags.set(name, { key: name.slice(2), ...spec })
  if (action === 'export') {
    add('--out', { type: 'path', required: true })
    add('--pass', { key: 'number', type: 'int' })
  } else if (action === 'status') {
    add('--artifact', { type: 'path' })
    add('--history', { type: 'flag' })
  } else {
    add('--artifact', { type: 'path' })
    add('--web-report', { key: 'web_report', type: 'path' })
    if (action === 'start') {
      add('--brief', { type: 'note', required: true })
      add('--snapshot', { type: 'flag' })
      add('--effort', { type: 'choice', choices: Object.keys(PRESETS), default: 'arcade' })
      add('--passes', { type: 'int' })
      add('--hours', { type: 'float' })
    }
    if (action === 'finish') {
      for (const check of CHECKS) add(`--${check}`, { type: 'note', required: true })
    } else {
      add('--evidence', { type: 'note', required: true })
      if (action !== 'start') {
        add('--change', { type: 'note', required: true })
        add('--next', { type: 'note', required: true })
      }
    }
  }
  const args = { action }
  const positionals = []
  const convert = (name, spec, raw) => {
    if (spec.type === 'note') return noteType(name, raw)
    if (spec.type === 'int') {
      if (!/^[+-]?\d+$/.test(raw.trim()) || !Number.isFinite(Number(raw))) fail(`argument ${name}: invalid int value: '${raw}'`)
      return Number(raw)
    }
    if (spec.type === 'float') {
      const trimmed = raw.trim()
      if (!/^[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|nan|inf|infinity)$/i.test(trimmed)) fail(`argument ${name}: invalid float value: '${raw}'`)
      return Number(trimmed)
    }
    if (spec.type === 'choice' && !spec.choices.includes(raw)) {
      fail(`argument ${name}: invalid choice: '${raw}' (choose from ${spec.choices.map((c) => `'${c}'`).join(', ')})`)
    }
    return raw
  }
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const eq = token.indexOf('=')
      const name = eq === -1 ? token : token.slice(0, eq)
      const inline = eq === -1 ? undefined : token.slice(eq + 1)
      const spec = flags.get(name)
      if (!spec) fail(`unrecognized arguments: ${token}`)
      if (spec.type === 'flag') {
        if (inline !== undefined) fail(`argument ${name}: ignored explicit argument '${inline}'`)
        args[spec.key] = true
        continue
      }
      let raw = inline
      if (raw === undefined) {
        if (i + 1 >= argv.length) fail(`argument ${name}: expected one argument`)
        raw = argv[++i]
      }
      args[spec.key] = convert(name, spec, raw)
    } else if (token.startsWith('-') && token !== '-') {
      fail(`unrecognized arguments: ${token}`)
    } else {
      positionals.push(token)
    }
  }
  for (const [name, spec] of flags) {
    if (spec.required && !(spec.key in args)) fail(`the following arguments are required: ${name}`)
  }
  if (action === 'status') {
    if (positionals.length > 1) fail(`unrecognized arguments: ${positionals.slice(1).join(' ')}`)
  } else {
    if (!positionals.length) fail('the following arguments are required: directory')
    if (positionals.length > 1) fail(`unrecognized arguments: ${positionals.slice(1).join(' ')}`)
  }
  for (const [, spec] of flags) if (spec.default !== undefined && !(spec.key in args)) args[spec.key] = spec.default
  if (action === 'start' && !('snapshot' in args)) args.snapshot = false
  if (action === 'status' && !('history' in args)) args.history = false
  return { ...args, directory: positionals.length ? positionals[0] : undefined }
}

function pyPath(value) { return value === '' ? '.' : value }

function formatIsoUtc(date) {
  const iso = date.toISOString()
  const [head, fraction] = iso.split('.')
  return `${head}.${fraction.slice(0, -1)}000+00:00`
}

function print(result) { process.stdout.write(JSON.stringify(result, null, 2) + '\n') }

function writeEntry(directory, index, entry) {
  const target = path.join(directory, `${String(index).padStart(6, '0')}.json`)
  // Exclusive create. A stale concurrent writer cannot replace the winning entry.
  const fd = openSync(target, 'wx')
  try { writeFileSync(fd, JSON.stringify(entry, null, 2) + '\n', 'utf8') } finally { closeSync(fd) }
}

function run(argv) {
  const parsed = parse(argv)
  if (parsed === null) return 0
  const { action, directory: rawDirectory, artifact: rawArtifact, web_report: rawWebReport, ...args } = parsed
  const directory = rawDirectory !== undefined ? pyPath(rawDirectory) : readPointer()
  const artifact = rawArtifact !== undefined ? pyPath(rawArtifact) : undefined
  const webReport = rawWebReport !== undefined ? pyPath(rawWebReport) : undefined
  let digest = artifact !== undefined ? fileHash(artifact) : null
  const records = action === 'start' ? [] : journal(directory)
  const state = action !== 'start' ? summarize(records) : null
  const snapshots = state === null ? Boolean(args.snapshot) : Boolean(records[0].snapshot)
  if (snapshots && (action === 'start' || action === 'keep') && artifact === undefined) {
    fail('snapshot runs need --artifact on start and keep')
  }
  if (action === 'export') {
    if (!snapshots) fail('no snapshot saved, only runs started with --snapshot can export')
    const number = args.number !== undefined ? args.number : state.best_pass
    if (!(number >= 0 && number <= state.passes)) fail('choose pass 0 or a kept pass from status --history')
    if (records[number].action !== 'start' && records[number].action !== 'keep') fail('choose pass 0 or a kept pass from status --history')
    const saved = records[number].sha256
    const source = verifySnapshot(directory, saved)
    const dest = resolveLoose(pyPath(args.out))
    if (isInside(dest, resolveLoose(directory))) fail('choose a new file outside the journal')
    copyNew(source, pyPath(args.out), saved)
    print({ ...state, exported: dest, exported_pass: number, exported_sha256: saved, journal: resolveLoose(directory) })
    return 0
  }
  if (action === 'status') {
    const result = { ...state }
    if (snapshots) result.best_snapshot = resolveLoose(verifySnapshot(directory, result.best_sha256))
    if (digest && !result.best_sha256) fail('best build has no fingerprint, inspect its evidence and replay it')
    if (digest && digest !== result.best_sha256) fail('artifact differs from the best build, check for newer edits')
    if (args.history) {
      result.history = records.filter((event) => event.action !== 'finish').map((event, i) => ({
        pass: i, decision: event.action, change: event.change ?? null, evidence: event.evidence,
        report: event.web?.report ?? null,
      }))
    }
    result.journal = resolveLoose(directory)
    print(result)
    return 0
  }
  let web
  if (webReport !== undefined) {
    web = webEvidence(webReport)
    const tested = web.sha256 ?? null
    if (tested && digest && tested !== digest) fail('web report tested a different artifact')
    digest = digest || tested
  }
  let entry
  if (action === 'start') {
    entry = { action, brief: args.brief, snapshot: args.snapshot, effort: args.effort, evidence: args.evidence }
  } else if (action === 'finish') {
    entry = { action }
    for (const key of CHECKS) entry[key] = args[key]
  } else {
    entry = { action, evidence: args.evidence, change: args.change, next: args.next }
  }
  if (web) entry.web = web
  if (digest) entry.sha256 = digest
  if (artifact !== undefined) entry.artifact = resolveLoose(artifact)
  if (action === 'start') {
    const passes = args.passes
    entry.schema = 'game-loop/1'
    entry.limit = passes !== undefined ? passes : PRESETS[args.effort]
    if (passes !== undefined && passes <= 0) fail('passes must be positive')
    const hours = args.hours
    if (hours !== undefined) {
      if (!Number.isFinite(hours) || hours <= 0) fail('hours must be finite and positive')
      const when = new Date(Date.now() + hours * 3600 * 1000)
      if (!Number.isFinite(when.getTime())) fail('hours must be finite and positive')
      entry.until = formatIsoUtc(when)
    }
  } else if (state.phase === 'review' && action !== 'finish') {
    fail('budget exhausted, verify the best build')
  }
  const result = summarize([...records, entry])
  if (!records.length) mkdirSync(directory)
  if (snapshots) {
    const saved = snapshotPath(directory, result.best_sha256)
    if ((action === 'start' || action === 'keep') && !existsSync(saved)) copyNew(artifact, saved, digest)
    result.best_snapshot = resolveLoose(verifySnapshot(directory, result.best_sha256))
  }
  writeEntry(directory, records.length, entry)
  if (!records.length) {
    try { writePointer(directory) } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      process.stderr.write(`game-loop: journal kept, but ${detail}. Give the user its path.\n`)
    }
  }
  result.journal = resolveLoose(directory)
  print(result)
  return 0
}

try {
  process.exitCode = run(process.argv.slice(2))
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error)
  process.stderr.write(`game-loop: ${detail}\n`)
  process.exitCode = 2
}
