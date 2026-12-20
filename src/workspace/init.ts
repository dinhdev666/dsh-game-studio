/**
 * Workspace initialization and status for DSH Game Studio.
 *
 * Initialization is local to one project: it copies the packaged studio
 * runtime into `<project>/.dsh`, installs a self-contained CLI copy, and adds
 * the template `project.yaml` only when the project has none. Existing files
 * are preserved unless the caller explicitly requests a refresh.
 */

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { loadStudioConfig, resolveSetting } from '../config/studio-config.js'
import {
  packageVersionFrom,
  skillsDirFrom,
  studioDirFrom,
  STUDIO_ID,
  STUDIO_LAUNCHER,
  STUDIO_MARKER,
} from '../paths.js'

export { STUDIO_LAUNCHER, STUDIO_MARKER }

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

export interface InitOptions {
  readonly target: string
  readonly packageRoot: string
  readonly dryRun?: boolean
  readonly refresh?: boolean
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

/** Read the initialized-workspace marker, if it is valid. */
export function readStudioMarker(target: string): { name: string; schemaVersion: number; version: string } | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(target, STUDIO_MARKER), 'utf8')) as Record<string, unknown>
    if (parsed.name !== STUDIO_ID || typeof parsed.version !== 'string') return undefined
    return {
      name: STUDIO_ID,
      schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : STUDIO_SCHEMA_VERSION,
      version: parsed.version,
    }
  } catch {
    return undefined
  }
}

/** True when `target` carries a valid studio initialization marker. */
export function isInitializedStudio(target: string): boolean {
  return readStudioMarker(target) !== undefined
}

/**
 * Initialize a project with the packaged studio runtime.
 *
 * @throws when the package payload is missing or a filesystem write fails.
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
  const version = packageVersion(packageRoot)
  const alreadyInitialized = isInitializedStudio(target)
  const copied: string[] = []
  const skippedExisting: string[] = []
  const writtenRuntime = new Set<string>()
  const dshDir = join(target, '.dsh')

  const copyOne = (source: string, destination: string, label: string, overwrite: boolean): void => {
    const exists = existsSync(destination)
    if (exists && !overwrite) {
      skippedExisting.push(label)
      return
    }
    copied.push(label)
    if (dryRun) return
    mkdirSync(dirname(destination), { recursive: true })
    copyFileSync(source, destination)
    try {
      chmodSync(destination, statSync(source).mode & 0o777)
    } catch {
      // Executable bits are best-effort on filesystems that do not expose them.
    }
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
    copyOne(join(distDir, rel), join(dshDir, 'runtime', rel), label, refresh)
    writtenRuntime.add(label)
  }

  const launcherDestination = join(target, STUDIO_LAUNCHER)
  const launcherExists = existsSync(launcherDestination)
  if (!launcherExists || refresh) {
    copied.push(STUDIO_LAUNCHER)
    if (!dryRun) {
      mkdirSync(dirname(launcherDestination), { recursive: true })
      writeFileSync(launcherDestination, LAUNCHER, 'utf8')
      try {
        chmodSync(launcherDestination, 0o755)
      } catch {
        // best-effort
      }
    }
  } else skippedExisting.push(STUDIO_LAUNCHER)

  const template = join(studioDir, 'project.yaml')
  const rootConfig = join(target, 'project.yaml')
  if (existsSync(template)) {
    if (!existsSync(rootConfig)) {
      copyOne(template, rootConfig, 'project.yaml', false)
    } else skippedExisting.push('project.yaml')
  }

  const markerDestination = join(target, STUDIO_MARKER)
  if (!existsSync(markerDestination) || refresh) {
    copied.push(STUDIO_MARKER)
    if (!dryRun) {
      mkdirSync(dshDir, { recursive: true })
      const marker = { name: STUDIO_ID, schemaVersion: STUDIO_SCHEMA_VERSION, version }
      writeFileSync(markerDestination, `${JSON.stringify(marker, null, 2)}\n`, 'utf8')
    }
  } else skippedExisting.push(STUDIO_MARKER)

  return {
    target,
    version,
    alreadyInitialized,
    dryRun,
    refresh,
    copied,
    skippedExisting,
    runtimeRefreshed: refresh && writtenRuntime.size > 0,
  }
}

export interface StudioStatus {
  readonly target: string
  readonly initialized: boolean
  readonly version?: string
  readonly stage: string
  readonly rigor: string
  readonly skillsInstalled: number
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
  const marker = readStudioMarker(target)
  const config = loadStudioConfig(target)
  const stage = resolveSetting(config, 'project.stage').value
  const rigor = resolveSetting(config, 'modes.rigor').value
  return {
    target,
    initialized: marker !== undefined,
    ...(marker === undefined ? {} : { version: marker.version }),
    stage: stage.length > 0 ? stage : 'unset',
    rigor,
    skillsInstalled: countSkillFiles(target),
  }
}
