/**
 * Workspace initialization, integrity checking, and status for DSH Game Studio.
 *
 * Initialization is local to one project: it copies the packaged studio
 * runtime into `<project>/.dsh`, installs a self-contained CLI copy, and adds
 * the template `project.yaml` only when the project has none. Existing files
 * are preserved unless the caller explicitly requests a refresh.
 *
 * All writes reject symlinked destination components and use a no-follow
 * temporary file plus rename, so a repository cannot redirect initialization
 * writes outside the project.
 */

import { createHash } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { loadStudioConfig, resolveSetting } from '../config/studio-config.js'
import {
  packageVersionFrom,
  skillsDirFrom,
  studioDirFrom,
  STUDIO_ID,
  STUDIO_LAUNCHER,
  STUDIO_MARKER,
  toPosixPath,
} from '../paths.js'

export { STUDIO_LAUNCHER, STUDIO_MARKER }

/** Current on-disk workspace schema written by this package. */
export const STUDIO_SCHEMA_VERSION = 1

const LAUNCHER = [
  '#!/usr/bin/env node',
  '// Managed by DSH Game Studio. Run `init --refresh` to update this runtime.',
  "import('../runtime/cli.js').catch((error) => {",
  "  console.error(`dsh-game-studio: runtime failed to load: ${error instanceof Error ? error.message : String(error)}`)",
  '  process.exitCode = 1',
  '})',
  '',
].join('\n')

let temporaryCounter = 0

export interface InitOptions {
  readonly target: string
  readonly packageRoot: string
  readonly dryRun?: boolean
  readonly refresh?: boolean
  readonly backup?: boolean | string
}

/** Planned file operations; a dry run reports the same plan it would apply. */
export interface WorkspaceFilePlan {
  readonly added: readonly string[]
  readonly updated: readonly string[]
  readonly removed: readonly string[]
  readonly preserved: readonly string[]
}

/** Marker migration details for `init --refresh --dry-run --json`. */
export interface WorkspaceMigrationPlan {
  readonly from: number | undefined
  readonly to: number
  readonly required: boolean
  readonly compatible: boolean
  readonly actions: readonly string[]
}

export interface InitResult {
  readonly target: string
  readonly version: string
  readonly alreadyInitialized: boolean
  readonly dryRun: boolean
  readonly refresh: boolean
  readonly copied: readonly string[]
  readonly skippedExisting: readonly string[]
  readonly runtimeRefreshed: boolean
  readonly backup?: string
  readonly plan: WorkspaceFilePlan
  readonly migration: WorkspaceMigrationPlan
}

export type StudioMarkerStatus = 'absent' | 'valid' | 'migratable' | 'future' | 'malformed'

export interface StudioMarker {
  readonly name: string
  readonly schemaVersion: number
  readonly version: string
}

export interface StudioMarkerInspection {
  readonly status: StudioMarkerStatus
  readonly path: string
  readonly supportedVersion: number
  readonly managedFiles: readonly string[]
  readonly marker?: StudioMarker
  readonly reason?: string
}

function walk(dir: string, prefix = ''): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(full, rel))
    else if (entry.isFile()) files.push(rel)
  }
  return files
}

function packageVersion(packageRoot: string): string {
  const version = packageVersionFrom(packageRoot)
  return version !== undefined && version.length > 0 ? version : '0.0.0'
}

/**
 * Map a packaged studio file to its workspace destination.
 *
 * Runtime files stay under .dsh/. Project-facing guides and registries are
 * installed at the project root from studio/scaffold/, and the root git
 * templates become .gitignore/.gitattributes. Those project files are always
 * installed non-destructively, including during --refresh.
 */
function workspaceDestination(rel: string): string | undefined {
  if (rel === 'project.yaml') return undefined
  if (rel === 'gitignore.template') return '.gitignore'
  if (rel === 'gitattributes.template') return '.gitattributes'
  if (rel.startsWith('scaffold/')) return rel.slice('scaffold/'.length)
  return `.dsh/${rel}`
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as NodeJS.ErrnoException).code : undefined
}

function existsLstat(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/**
 * Reject any symlink component at or below the target. Canonical containment
 * is checked for existing ancestors so alternate path spellings cannot escape.
 */
function assertNoSymlinkComponents(targetRoot: string, destination: string): void {
  const rel = relative(targetRoot, destination)
  if (!isWithin(targetRoot, destination)) {
    throw new Error(`dsh-game-studio: refusing to write outside the target: ${destination}`)
  }
  const realRoot = existsSync(targetRoot) ? realpathSync(targetRoot) : targetRoot
  let current = targetRoot
  if (rel.length === 0) return
  for (const segment of rel.split(sep)) {
    current = join(current, segment)
    let info
    try {
      info = lstatSync(current)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') continue
      throw error
    }
    if (info.isSymbolicLink()) {
      throw new Error(`dsh-game-studio: refusing to write through symlink ${toPosixPath(relative(targetRoot, current))}`)
    }
    const canonical = realpathSync(current)
    if (canonical !== realRoot && !isWithin(realRoot, canonical)) {
      throw new Error(`dsh-game-studio: refusing to write outside the canonical target: ${toPosixPath(relative(targetRoot, current))}`)
    }
  }
}

/** Create directories one segment at a time, rejecting symlinked ancestors. */
function ensureSafeDirectory(targetRoot: string, directory: string): void {
  const rel = relative(targetRoot, directory)
  if (!isWithin(targetRoot, directory)) {
    throw new Error(`dsh-game-studio: refusing to create a directory outside the target: ${directory}`)
  }
  assertNoSymlinkComponents(targetRoot, directory)
  if (!existsLstat(targetRoot)) mkdirSync(targetRoot, { recursive: true })
  const rootInfo = lstatSync(targetRoot)
  if (!rootInfo.isDirectory() && !rootInfo.isSymbolicLink()) {
    throw new Error(`dsh-game-studio: target is not a directory: ${targetRoot}`)
  }
  let current = targetRoot
  if (rel.length === 0) return
  for (const segment of rel.split(sep)) {
    current = join(current, segment)
    if (existsLstat(current)) {
      const info = lstatSync(current)
      if (info.isSymbolicLink()) {
        throw new Error(`dsh-game-studio: refusing to write through symlink ${toPosixPath(relative(targetRoot, current))}`)
      }
      if (!info.isDirectory()) throw new Error(`dsh-game-studio: path component is not a directory: ${current}`)
    } else {
      mkdirSync(current)
    }
  }
}

interface TempTarget {
  readonly temporary: string
  readonly destination: string
}

function temporaryTarget(destination: string): TempTarget {
  temporaryCounter += 1
  return {
    temporary: join(dirname(destination), `.${basename(destination)}.tmp-${process.pid}-${temporaryCounter}`),
    destination,
  }
}

function atomicCopy(targetRoot: string, source: string, destination: string, mode: number): void {
  ensureSafeDirectory(targetRoot, dirname(destination))
  assertNoSymlinkComponents(targetRoot, destination)
  const temp = temporaryTarget(destination)
  try {
    copyFileSync(source, temp.temporary, fsConstants.COPYFILE_EXCL)
    try {
      chmodSync(temp.temporary, mode & 0o777)
    } catch {
      // Executable bits are best-effort on filesystems that do not expose them.
    }
    assertNoSymlinkComponents(targetRoot, destination)
    renameSync(temp.temporary, temp.destination)
  } catch (error) {
    try {
      unlinkSync(temp.temporary)
    } catch {
      // The temporary file may not exist when the copy itself failed.
    }
    throw error
  }
}

function atomicWrite(targetRoot: string, destination: string, content: string, mode?: number): void {
  ensureSafeDirectory(targetRoot, dirname(destination))
  assertNoSymlinkComponents(targetRoot, destination)
  const temp = temporaryTarget(destination)
  let fd: number | undefined
  try {
    fd = openSync(temp.temporary, 'wx', mode ?? 0o644)
    writeSync(fd, content, null, 'utf8')
    closeSync(fd)
    fd = undefined
    if (mode !== undefined) {
      try {
        chmodSync(temp.temporary, mode)
      } catch {
        // best-effort
      }
    }
    assertNoSymlinkComponents(targetRoot, destination)
    renameSync(temp.temporary, temp.destination)
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        // best-effort
      }
    }
    try {
      unlinkSync(temp.temporary)
    } catch {
      // The temporary file may not exist when the open itself failed.
    }
    throw error
  }
}

function inspectRawMarker(target: string): { raw?: Record<string, unknown>; status: StudioMarkerStatus; reason?: string } {
  const path = join(target, STUDIO_MARKER)
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { status: 'absent' }
    return { status: 'malformed', reason: 'marker is not valid JSON' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { status: 'malformed', reason: 'marker must be a JSON object' }
  }
  const raw = parsed as Record<string, unknown>
  if (raw.name !== STUDIO_ID) return { raw, status: 'malformed', reason: `marker name must be ${STUDIO_ID}` }
  if (typeof raw.version !== 'string' || raw.version.length === 0) {
    return { raw, status: 'malformed', reason: 'marker version must be a nonempty string' }
  }
  const schemaVersion = raw.schemaVersion === undefined ? STUDIO_SCHEMA_VERSION : raw.schemaVersion
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 0) {
    return { raw, status: 'malformed', reason: 'marker schemaVersion must be a nonnegative integer' }
  }
  if (schemaVersion > STUDIO_SCHEMA_VERSION) {
    return {
      raw,
      status: 'future',
      reason: `workspace schemaVersion ${schemaVersion} is newer than supported schemaVersion ${STUDIO_SCHEMA_VERSION}`,
    }
  }
  return { raw, status: schemaVersion < STUDIO_SCHEMA_VERSION ? 'migratable' : 'valid' }
}

/** Inspect marker validity, compatibility, and the managed-file record. */
export function inspectStudioMarker(targetInput: string): StudioMarkerInspection {
  const target = resolve(targetInput)
  const path = join(target, STUDIO_MARKER)
  const inspected = inspectRawMarker(target)
  const raw = inspected.raw
  const marker = raw !== undefined && (inspected.status === 'valid' || inspected.status === 'migratable')
    ? {
        name: STUDIO_ID,
        schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : STUDIO_SCHEMA_VERSION,
        version: typeof raw.version === 'string' ? raw.version : '',
      }
    : undefined
  const managedFiles = Array.isArray(raw?.managedFiles)
    ? raw.managedFiles.filter((entry): entry is string => typeof entry === 'string')
    : []
  return {
    status: inspected.status,
    path,
    supportedVersion: STUDIO_SCHEMA_VERSION,
    managedFiles,
    ...(marker === undefined ? {} : { marker }),
    ...(inspected.reason === undefined ? {} : { reason: inspected.reason }),
  }
}

/** Read the initialized-workspace marker, if it is compatible. */
export function readStudioMarker(target: string): StudioMarker | undefined {
  return inspectStudioMarker(target).marker
}

/** True when `target` carries a compatible studio initialization marker. */
export function isInitializedStudio(target: string): boolean {
  return readStudioMarker(target) !== undefined
}

function managedLabel(label: string): boolean {
  if (label.includes('\\') || label.includes(':')) return false
  const parts = label.split('/')
  return label.startsWith('.dsh/')
    && parts.length > 1
    && parts.every((part) => part.length > 0 && part !== '.' && part !== '..')
    && !label.startsWith('.dsh/qa-state/')
}

/**
 * Reconstruct the managed set for workspaces created before the marker
 * recorded it. The installed runtime manifest and generated runtime directory
 * identify only files this package owns; unrecorded user files stay untouched.
 */
function legacyManagedFiles(target: string): string[] {
  const labels = new Set<string>([STUDIO_LAUNCHER, STUDIO_MARKER, '.dsh/runtime-manifest.json'])
  try {
    const raw = JSON.parse(readFileSync(join(target, '.dsh', 'runtime-manifest.json'), 'utf8')) as { files?: unknown }
    if (Array.isArray(raw.files)) {
      for (const entry of raw.files) {
        if (typeof entry !== 'object' || entry === null) continue
        const path = (entry as { path?: unknown }).path
        if (typeof path !== 'string' || !path.startsWith('studio/')) continue
        const destination = workspaceDestination(path.slice('studio/'.length))
        if (destination?.startsWith('.dsh/') === true && managedLabel(destination)) labels.add(destination)
      }
    }
  } catch {
    // A missing or malformed legacy manifest still leaves the known runtime paths.
  }
  const runtimeRoot = join(target, '.dsh', 'runtime')
  if (existsSync(runtimeRoot)) {
    for (const rel of walk(runtimeRoot)) {
      const label = `.dsh/runtime/${rel}`
      if (managedLabel(label)) labels.add(label)
    }
  }
  return [...labels].sort((left, right) => left.localeCompare(right))
}

function effectiveManagedFiles(target: string, inspection: StudioMarkerInspection): string[] {
  const recorded = inspection.managedFiles.filter(managedLabel)
  if (recorded.length > 0) return recorded
  if (inspection.status === 'valid' || inspection.status === 'migratable') return legacyManagedFiles(target)
  return []
}

function destinationOfLabel(target: string, label: string): string {
  return join(target, ...label.split('/'))
}

/** Remove one previously managed file without following symlinks. */
function pruneManagedFile(target: string, label: string): void {
  if (!managedLabel(label)) return
  const destination = destinationOfLabel(target, label)
  const dshDir = join(target, '.dsh')
  if (!isWithin(dshDir, destination) || destination === dshDir) return
  assertNoSymlinkComponents(target, dirname(destination))
  let info
  try {
    info = lstatSync(destination)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return
    throw error
  }
  if (info.isDirectory()) return
  unlinkSync(destination)
  let parent = dirname(destination)
  while (parent !== dshDir && isWithin(dshDir, parent)) {
    try {
      if (readdirSync(parent).length > 0) break
      rmdirSync(parent)
    } catch {
      break
    }
    parent = dirname(parent)
  }
}

function migrationPlan(from: number | undefined, removed: readonly string[]): WorkspaceMigrationPlan {
  const required = from !== undefined && from < STUDIO_SCHEMA_VERSION
  const actions: string[] = []
  if (from === undefined) actions.push(`initialize workspace schema ${STUDIO_SCHEMA_VERSION}`)
  else if (required) actions.push(`upgrade workspace schema ${from} -> ${STUDIO_SCHEMA_VERSION}`)
  else actions.push(`workspace schema ${from} is current`)
  if (removed.length > 0) actions.push(`prune ${removed.length} obsolete managed file${removed.length === 1 ? '' : 's'}`)
  return {
    from,
    to: STUDIO_SCHEMA_VERSION,
    required,
    compatible: true,
    actions,
  }
}

function backupDestination(target: string, requested: boolean | string): string {
  if (typeof requested === 'string' && requested.length > 0) return resolve(requested)
  const stamp = new Date().toISOString().replace(/[-:]/gu, '').replace(/\.\d+Z$/u, 'Z')
  const base = join(target, '.dsh-backup', stamp)
  let candidate = base
  let suffix = 1
  while (existsLstat(candidate)) {
    candidate = `${base}-${suffix}`
    suffix += 1
  }
  return candidate
}

/** Snapshot managed files and the marker before refresh mutates the workspace. */
function createBackup(target: string, backupPath: string, labels: readonly string[]): void {
  if (existsLstat(backupPath)) throw new Error(`dsh-game-studio: refusing to overwrite existing backup: ${backupPath}`)
  if (isWithin(target, backupPath)) ensureSafeDirectory(target, backupPath)
  else mkdirSync(backupPath, { recursive: true })
  for (const label of new Set([...labels, STUDIO_MARKER])) {
    if (!managedLabel(label) && label !== STUDIO_MARKER) continue
    const source = destinationOfLabel(target, label)
    let info
    try {
      info = lstatSync(source)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') continue
      throw error
    }
    if (info.isSymbolicLink()) throw new Error(`dsh-game-studio: refusing to back up symlink ${label}`)
    if (!info.isFile()) continue
    const destination = destinationOfLabel(backupPath, label)
    ensureSafeDirectory(backupPath, dirname(destination))
    copyFileSync(source, destination, fsConstants.COPYFILE_EXCL)
  }
}

/**
 * Initialize a project with the packaged studio runtime.
 *
 * @throws when the package payload is missing, a destination contains a
 * symlink, the marker schema is newer than this runtime, or a write fails.
 */
export function initializeWorkspace(options: InitOptions): InitResult {
  const packageRoot = resolve(options.packageRoot)
  const target = resolve(options.target)
  const dryRun = options.dryRun === true
  const refresh = options.refresh === true
  const studioDir = studioDirFrom(packageRoot)
  const distDir = join(packageRoot, 'dist')
  if (!existsSync(skillsDirFrom(packageRoot)) || !existsSync(join(distDir, 'cli.js'))) {
    throw new Error('dsh-game-studio: packaged studio runtime is incomplete; run `pnpm run build` and `pnpm run generate:studio`')
  }
  if (existsSync(target) && !statSync(target).isDirectory()) {
    throw new Error(`dsh-game-studio: target is not a directory: ${target}`)
  }
  const inspection = inspectStudioMarker(target)
  if (inspection.status === 'future') {
    throw new Error(`dsh-game-studio: incompatible workspace: ${inspection.reason ?? 'newer schemaVersion'}; update DSH Game Studio`)
  }
  const previousMigratable = inspection.status === 'migratable' ? inspection.marker?.schemaVersion : undefined
  const previousSchemaVersion = inspection.marker?.schemaVersion
  const priorManaged = new Set(effectiveManagedFiles(target, inspection))
  const backupRequested = options.backup !== undefined && options.backup !== false
  if (backupRequested && !refresh) throw new Error('dsh-game-studio: backup requires refresh')
  let backupPath: string | undefined
  if (backupRequested) {
    backupPath = backupDestination(target, options.backup ?? true)
    if (existsLstat(backupPath)) throw new Error(`dsh-game-studio: refusing to overwrite existing backup: ${backupPath}`)
    if (!dryRun) createBackup(target, backupPath, [...priorManaged])
  }
  const version = packageVersion(packageRoot)
  const alreadyInitialized = inspection.marker !== undefined
  const copied: string[] = []
  const skippedExisting: string[] = []
  const added: string[] = []
  const updated: string[] = []
  const preserved: string[] = []
  const plannedManaged = new Set<string>()
  const dshDir = join(target, '.dsh')
  let writtenRuntime = 0

  const copyOne = (source: string, destination: string, label: string, overwrite: boolean): boolean => {
    assertNoSymlinkComponents(target, destination)
    const exists = existsLstat(destination)
    if (label.startsWith('.dsh/')) plannedManaged.add(label)
    if (exists && !overwrite) {
      skippedExisting.push(label)
      preserved.push(label)
      return false
    }
    copied.push(label)
    if (exists) updated.push(label)
    else added.push(label)
    if (dryRun) return false
    atomicCopy(target, source, destination, statSync(source).mode & 0o777)
    return true
  }

  const studioFiles = walk(studioDir)
  for (const rel of studioFiles) {
    const destination = workspaceDestination(rel)
    if (destination === undefined) continue
    const overwrite = destination.startsWith('.dsh/') && refresh
    copyOne(join(studioDir, rel), join(target, destination), destination, overwrite)
  }

  const runtimeFiles = walk(distDir).filter((rel) => rel.endsWith('.js'))
  for (const rel of runtimeFiles) {
    const label = `.dsh/runtime/${rel}`
    if (copyOne(join(distDir, rel), join(dshDir, 'runtime', rel), label, refresh)) writtenRuntime += 1
  }

  const launcherDestination = join(target, STUDIO_LAUNCHER)
  assertNoSymlinkComponents(target, launcherDestination)
  plannedManaged.add(STUDIO_LAUNCHER)
  const launcherExists = existsLstat(launcherDestination)
  if (!launcherExists || refresh) {
    copied.push(STUDIO_LAUNCHER)
    if (launcherExists) updated.push(STUDIO_LAUNCHER)
    else added.push(STUDIO_LAUNCHER)
    if (!dryRun) atomicWrite(target, launcherDestination, LAUNCHER, 0o755)
  } else {
    skippedExisting.push(STUDIO_LAUNCHER)
    preserved.push(STUDIO_LAUNCHER)
  }

  const template = join(studioDir, 'project.yaml')
  const rootConfig = join(target, 'project.yaml')
  if (existsSync(template)) {
    if (!existsLstat(rootConfig)) {
      copyOne(template, rootConfig, 'project.yaml', false)
    } else {
      skippedExisting.push('project.yaml')
      preserved.push('project.yaml')
    }
  }

  const markerDestination = join(target, STUDIO_MARKER)
  assertNoSymlinkComponents(target, markerDestination)
  plannedManaged.add(STUDIO_MARKER)
  const markerExists = existsLstat(markerDestination)
  const writeMarker = !markerExists || refresh || inspection.status === 'malformed'
  if (writeMarker) {
    copied.push(STUDIO_MARKER)
    if (markerExists) updated.push(STUDIO_MARKER)
    else added.push(STUDIO_MARKER)
  } else {
    skippedExisting.push(STUDIO_MARKER)
    preserved.push(STUDIO_MARKER)
  }

  const removed = refresh
    ? [...priorManaged].filter((label) => !plannedManaged.has(label)).sort((left, right) => left.localeCompare(right))
    : []
  if (!dryRun) {
    for (const label of removed) pruneManagedFile(target, label)
    if (writeMarker) {
      const marker = {
        name: STUDIO_ID,
        schemaVersion: STUDIO_SCHEMA_VERSION,
        version,
        managedFiles: [...plannedManaged].filter(managedLabel).sort((left, right) => left.localeCompare(right)),
      }
      atomicWrite(target, markerDestination, `${JSON.stringify(marker, null, 2)}\n`, 0o644)
    }
  }

  return {
    target,
    version,
    alreadyInitialized,
    dryRun,
    refresh,
    copied,
    skippedExisting,
    runtimeRefreshed: refresh && !dryRun && writtenRuntime > 0,
    ...(backupPath === undefined ? {} : { backup: backupPath }),
    plan: { added, updated, removed, preserved },
    migration: migrationPlan(previousMigratable ?? previousSchemaVersion, removed),
  }
}

export interface StudioStatus {
  readonly target: string
  readonly initialized: boolean
  readonly version?: string
  readonly stage: string
  readonly rigor: string
  readonly skillsInstalled: number
  readonly schemaVersion?: number
  readonly schemaState: StudioMarkerStatus
  readonly schemaWarning?: string
}

function countSkillFiles(root: string): number {
  try {
    return readdirSync(join(root, '.dsh', 'skills'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(root, '.dsh', 'skills', entry.name, 'SKILL.md')))
      .length
  } catch {
    return 0
  }
}

/** Observe the local studio state without modifying files. */
export function studioStatus(targetInput: string): StudioStatus {
  const target = resolve(targetInput)
  const inspection = inspectStudioMarker(target)
  const marker = inspection.marker
  const config = loadStudioConfig(target)
  const stage = resolveSetting(config, 'project.stage').value
  const rigor = resolveSetting(config, 'modes.rigor').value
  return {
    target,
    initialized: marker !== undefined,
    ...(marker === undefined ? {} : { version: marker.version, schemaVersion: marker.schemaVersion }),
    stage: stage.length > 0 ? stage : 'unset',
    rigor,
    skillsInstalled: countSkillFiles(target),
    schemaState: inspection.status,
    ...(inspection.reason === undefined ? {} : { schemaWarning: inspection.reason }),
  }
}

export interface WorkspaceDoctorIssue {
  readonly path: string
  readonly reason: string
}

/** Read-only integrity report for installed managed files. */
export interface WorkspaceDoctorReport {
  readonly target: string
  readonly status: 'healthy' | 'warnings' | 'failures'
  readonly healthy: boolean
  readonly checked: number
  readonly missing: readonly string[]
  readonly modified: readonly string[]
  readonly obsolete: readonly string[]
  readonly errors: readonly WorkspaceDoctorIssue[]
  readonly warnings: readonly WorkspaceDoctorIssue[]
  readonly suggestions: readonly string[]
}

interface ManifestEntry {
  readonly path: string
  readonly sha256?: string
  readonly bytes?: number
}

function readManifest(packageRoot: string): { path: string; entries: ManifestEntry[]; error?: string } | undefined {
  const candidates = [join(packageRoot, 'studio', 'runtime-manifest.json'), join(packageRoot, 'runtime-manifest.json')]
  for (const path of candidates) {
    if (!existsSync(path)) continue
    let parsed: { files?: unknown }
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8')) as { files?: unknown }
    } catch {
      return { path, entries: [], error: 'packaged runtime-manifest.json is not valid JSON' }
    }
    if (typeof parsed !== 'object' || parsed === null || !Array.isArray(parsed.files)) {
      return { path, entries: [], error: 'packaged runtime-manifest.json has an invalid shape' }
    }
    const entries: ManifestEntry[] = []
    for (const raw of parsed.files) {
      if (typeof raw !== 'object' || raw === null) continue
      const record = raw as Record<string, unknown>
      if (typeof record.path !== 'string' || !record.path.startsWith('studio/')) continue
      entries.push({
        path: record.path,
        ...(typeof record.sha256 === 'string' ? { sha256: record.sha256 } : {}),
        ...(typeof record.bytes === 'number' && Number.isInteger(record.bytes) ? { bytes: record.bytes } : {}),
      })
    }
    return { path, entries }
  }
  return undefined
}

function runtimeSource(packageRoot: string): { root: string; files: string[] } | undefined {
  const dist = join(packageRoot, 'dist')
  const runtime = join(packageRoot, 'runtime')
  if (existsSync(dist)) return { root: dist, files: walk(dist).filter((rel) => rel.endsWith('.js')) }
  if (existsSync(runtime)) return { root: runtime, files: walk(runtime).filter((rel) => rel.endsWith('.js')) }
  return undefined
}

/**
 * Verify installed managed files against the packaged manifest. This function
 * never writes and never follows a symlinked managed file.
 */
export function doctorWorkspace(options: { target: string; packageRoot: string }): WorkspaceDoctorReport {
  const target = resolve(options.target)
  const packageRoot = resolve(options.packageRoot)
  const manifest = readManifest(packageRoot)
  if (manifest === undefined) {
    const issue = { path: STUDIO_MARKER, reason: 'packaged runtime-manifest.json not found' }
    return {
      target,
      status: 'failures',
      healthy: false,
      checked: 0,
      missing: [],
      modified: [],
      obsolete: [],
      errors: [issue],
      warnings: [],
      suggestions: ['Reinstall DSH Game Studio or run `init --refresh` from a complete package.'],
    }
  }
  if (manifest.error !== undefined) {
    return {
      target,
      status: 'failures',
      healthy: false,
      checked: 0,
      missing: [],
      modified: [],
      obsolete: [],
      errors: [{ path: toPosixPath(relative(packageRoot, manifest.path)), reason: manifest.error }],
      warnings: [],
      suggestions: ['Reinstall DSH Game Studio or run `init --refresh` from a complete package.'],
    }
  }
  const inspection = inspectStudioMarker(target)
  const expected = new Map<string, ManifestEntry | undefined>()
  for (const entry of manifest.entries) {
    const destination = workspaceDestination(entry.path.slice('studio/'.length))
    if (destination === undefined || !destination.startsWith('.dsh/')) continue
    expected.set(destination, entry)
  }
  const runtime = runtimeSource(packageRoot)
  if (runtime !== undefined) {
    for (const rel of runtime.files) {
      const source = join(runtime.root, ...rel.split('/'))
      const data = readFileSync(source)
      expected.set(`.dsh/runtime/${rel}`, {
        path: `runtime/${rel}`,
        sha256: createHash('sha256').update(data).digest('hex'),
        bytes: data.byteLength,
      })
    }
  }
  expected.set(STUDIO_LAUNCHER, undefined)
  expected.set(STUDIO_MARKER, undefined)
  expected.set('.dsh/runtime-manifest.json', undefined)

  const missing: string[] = []
  const modified: string[] = []
  const errors: WorkspaceDoctorIssue[] = []
  if (inspection.status === 'future' || inspection.status === 'malformed') {
    errors.push({ path: STUDIO_MARKER, reason: inspection.reason ?? `workspace marker is ${inspection.status}` })
  } else if (inspection.status === 'absent') {
    errors.push({ path: STUDIO_MARKER, reason: 'workspace marker is missing' })
  }
  for (const [label, entry] of [...expected.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const destination = destinationOfLabel(target, label)
    let info
    try {
      info = lstatSync(destination)
    } catch {
      missing.push(label)
      errors.push({ path: label, reason: 'missing managed file' })
      continue
    }
    if (info.isSymbolicLink()) {
      modified.push(label)
      errors.push({ path: label, reason: 'managed file is a symlink' })
      continue
    }
    if (entry?.sha256 === undefined) continue
    let data: Buffer
    try {
      data = readFileSync(destination)
    } catch {
      modified.push(label)
      errors.push({ path: label, reason: 'managed file cannot be read' })
      continue
    }
    const digest = createHash('sha256').update(data).digest('hex')
    if (digest !== entry.sha256 || (entry.bytes !== undefined && data.byteLength !== entry.bytes)) {
      modified.push(label)
      errors.push({ path: label, reason: 'content differs from the packaged manifest' })
    }
  }

  const obsolete: string[] = []
  const warnings: WorkspaceDoctorIssue[] = []
  for (const label of new Set(effectiveManagedFiles(target, inspection))) {
    if (expected.has(label)) continue
    if (!existsLstat(destinationOfLabel(target, label))) continue
    obsolete.push(label)
    warnings.push({ path: label, reason: 'obsolete managed file left by an earlier version' })
  }
  obsolete.sort((left, right) => left.localeCompare(right))
  const suggestions: string[] = []
  if (errors.length > 0) suggestions.push('Run `init --refresh` to repair managed files.')
  if (warnings.length > 0) suggestions.push('Run `init --refresh` to prune obsolete managed files; project files and QA state are preserved.')
  const status = errors.length > 0 ? 'failures' : warnings.length > 0 ? 'warnings' : 'healthy'
  return {
    target,
    status,
    healthy: status === 'healthy',
    checked: expected.size,
    missing,
    modified,
    obsolete,
    errors,
    warnings,
    suggestions,
  }
}
