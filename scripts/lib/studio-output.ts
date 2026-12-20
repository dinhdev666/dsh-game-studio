/**
 * Deterministic, transactional replacement of the generated studio tree.
 *
 * A generation run first writes every file into a sibling staging directory,
 * verifies the staged bytes, then swaps the tree and root files into place.
 * Any failure restores the previous tree and keeps the backup for inspection
 * when rollback itself fails.
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { sha256, walkFiles } from './fs-tree.js'

export interface PlannedFile {
  /** Path relative to the tree root (studioDir or repoRoot for root files). */
  readonly path: string
  readonly content: Buffer | string
  readonly mode?: number
}

export interface OutputPlan {
  readonly repoRoot: string
  readonly studioDir: string
  readonly files: readonly PlannedFile[]
  /** Files installed beside the tree, such as upstream.lock.json. */
  readonly rootFiles?: readonly PlannedFile[]
}

export interface OutputDrift {
  readonly missing: readonly string[]
  readonly changed: readonly string[]
  readonly extra: readonly string[]
  readonly rootMissing: readonly string[]
  readonly rootChanged: readonly string[]
}

export interface TransactionIo {
  readonly renameSync: (from: string, to: string) => void
}

const DEFAULT_MODE = 0o644

function contentBuffer(file: PlannedFile): Buffer {
  return typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : file.content
}

function assertSafeRelative(path: string, label: string): void {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) {
    throw new Error(`${label}: unsafe relative path ${JSON.stringify(path)}`)
  }
}

function sortedFiles(files: readonly PlannedFile[], label: string): PlannedFile[] {
  const seen = new Set<string>()
  const sorted = [...files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  for (const file of sorted) {
    assertSafeRelative(file.path, label)
    if (seen.has(file.path)) throw new Error(`${label}: duplicate path ${file.path}`)
    seen.add(file.path)
  }
  return sorted
}

/** Compare an in-memory plan with the files currently on disk without writing. */
export function checkOutputPlan(plan: OutputPlan): OutputDrift {
  const expected = new Map(sortedFiles(plan.files, 'studio plan').map((file) => [file.path, contentBuffer(file)]))
  const actual = new Set(walkFiles(plan.studioDir, true))
  const missing = [...expected.keys()].filter((path) => !actual.has(path)).sort()
  const changed = [...expected.keys()].filter((path) => {
    if (!actual.has(path)) return false
    try {
      return !readFileSync(join(plan.studioDir, ...path.split('/'))).equals(expected.get(path) ?? Buffer.alloc(0))
    } catch {
      return true
    }
  }).sort()
  const extra = [...actual].filter((path) => !expected.has(path)).sort()

  const rootMissing: string[] = []
  const rootChanged: string[] = []
  for (const file of sortedFiles(plan.rootFiles ?? [], 'root plan')) {
    const target = join(plan.repoRoot, ...file.path.split('/'))
    if (!existsSync(target)) {
      rootMissing.push(file.path)
      continue
    }
    try {
      if (!readFileSync(target).equals(contentBuffer(file))) rootChanged.push(file.path)
    } catch {
      rootChanged.push(file.path)
    }
  }
  return { missing, changed, extra, rootMissing, rootChanged }
}

export function hasOutputDrift(drift: OutputDrift): boolean {
  return drift.missing.length > 0 || drift.changed.length > 0 || drift.extra.length > 0 || drift.rootMissing.length > 0 || drift.rootChanged.length > 0
}

function writeStagedTree(root: string, files: readonly PlannedFile[], label: string): void {
  for (const file of sortedFiles(files, label)) {
    const destination = join(root, ...file.path.split('/'))
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, contentBuffer(file))
    chmodSync(destination, file.mode ?? DEFAULT_MODE)
  }
}

function verifyStagedTree(root: string, files: readonly PlannedFile[], label: string): void {
  const expected = sortedFiles(files, label)
  const actual = walkFiles(root)
  if (actual.length !== expected.length) throw new Error(`${label}: staged ${actual.length} files, expected ${expected.length}`)
  for (const file of expected) {
    const data = readFileSync(join(root, ...file.path.split('/')))
    const content = contentBuffer(file)
    if (data.byteLength !== content.byteLength || sha256(data) !== sha256(content)) {
      throw new Error(`${label}: staged bytes do not match the plan at ${file.path}`)
    }
  }
}

function ensureInside(parent: string, child: string, label: string): void {
  const rel = relative(resolve(parent), resolve(child))
  if (rel.length === 0 || rel.startsWith('..') || rel.startsWith('/') || /^[A-Za-z]:/u.test(rel)) {
    throw new Error(`${label}: path is outside its parent: ${child}`)
  }
}

/**
 * Replace `studioDir` and any root files transactionally. The returned backups
 * are removed on success and after a successful rollback.
 */
export function writeOutputPlanTransactionally(plan: OutputPlan, io: TransactionIo = { renameSync }): void {
  const studioDir = resolve(plan.studioDir)
  ensureInside(plan.repoRoot, studioDir, 'studioDir')
  const files = sortedFiles(plan.files, 'studio plan')
  const rootFiles = sortedFiles(plan.rootFiles ?? [], 'root plan')
  for (const file of rootFiles) ensureInside(plan.repoRoot, join(plan.repoRoot, ...file.path.split('/')), 'root file')

  const stageDir = mkdtempSync(join(plan.repoRoot, '.studio-stage-'))
  const backupDir = mkdtempSync(join(plan.repoRoot, '.studio-backup-'))
  const stagedStudio = join(stageDir, 'studio')
  const stagedRoot = join(stageDir, 'root')
  const backupStudio = join(backupDir, 'studio')
  const backupRoot = join(backupDir, 'root')
  let studioBackedUp = false
  let studioInstalled = false
  const backedUpRoots = new Set<string>()
  const installedRoots = new Set<string>()
  let succeeded = false
  let rolledBack = true

  try {
    mkdirSync(stagedStudio, { recursive: true })
    writeStagedTree(stagedStudio, files, 'studio stage')
    verifyStagedTree(stagedStudio, files, 'studio stage')
    mkdirSync(stagedRoot, { recursive: true })
    writeStagedTree(stagedRoot, rootFiles, 'root stage')
    verifyStagedTree(stagedRoot, rootFiles, 'root stage')

    if (existsSync(studioDir)) {
      io.renameSync(studioDir, backupStudio)
      studioBackedUp = true
    }
    for (const file of rootFiles) {
      const destination = join(plan.repoRoot, ...file.path.split('/'))
      if (!existsSync(destination)) continue
      const backup = join(backupRoot, ...file.path.split('/'))
      mkdirSync(dirname(backup), { recursive: true })
      io.renameSync(destination, backup)
      backedUpRoots.add(file.path)
    }

    io.renameSync(stagedStudio, studioDir)
    studioInstalled = true
    for (const file of rootFiles) {
      const staged = join(stagedRoot, ...file.path.split('/'))
      const destination = join(plan.repoRoot, ...file.path.split('/'))
      io.renameSync(staged, destination)
      installedRoots.add(file.path)
    }
    succeeded = true
  } catch (error) {
    try {
      if (studioInstalled) rmSync(studioDir, { recursive: true, force: true })
      for (const path of installedRoots) rmSync(join(plan.repoRoot, ...path.split('/')), { force: true })
      for (const path of [...backedUpRoots].reverse()) {
        const destination = join(plan.repoRoot, ...path.split('/'))
        mkdirSync(dirname(destination), { recursive: true })
        io.renameSync(join(backupRoot, ...path.split('/')), destination)
      }
      if (studioBackedUp) io.renameSync(backupStudio, studioDir)
    } catch (rollbackError) {
      rolledBack = false
      throw new AggregateError(
        [error, rollbackError],
        `studio transaction failed and rollback did not complete; backup retained at ${backupDir}`,
      )
    }
    throw error
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
    if (succeeded || rolledBack) rmSync(backupDir, { recursive: true, force: true })
  }
}
