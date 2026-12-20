#!/usr/bin/env tsx
/**
 * Fetch the pinned upstream checkout into the ignored refers/ directory.
 *
 * The catalog generator and its drift check require this checkout. CI uses
 * this script so the upstream URL and commit stay in scripts/lib/upstream-meta.ts.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UPSTREAM_METADATA } from './lib/upstream-meta.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const TARGET = join(REPO_ROOT, 'refers', 'Claude-Code-Game-Studios')

function git(args: readonly string[], cwd: string): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('git', [...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (result.error !== undefined) throw result.error
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: (result.stderr ?? '').trim() }
}

function run(args: readonly string[], cwd: string): void {
  const result = spawnSync('git', [...args], { cwd, stdio: 'inherit' })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed with status ${String(result.status)}`)
}

export function main(): number {
  if (existsSync(join(TARGET, '.claude', 'skills'))) {
    const head = git(['rev-parse', 'HEAD'], TARGET)
    if (head.status === 0 && head.stdout.trim() === UPSTREAM_METADATA.commit) {
      process.stdout.write(`Upstream checkout is already at ${UPSTREAM_METADATA.version} (${UPSTREAM_METADATA.commit}).\n`)
      return 0
    }
  }
  mkdirSync(dirname(TARGET), { recursive: true })
  if (!existsSync(join(TARGET, '.git'))) {
    if (existsSync(TARGET)) throw new Error(`fetch-upstream: ${toRelative(TARGET)} exists but is not a Git checkout`)
    run(['init', '--quiet', TARGET], REPO_ROOT)
    run(['remote', 'add', 'origin', UPSTREAM_METADATA.repository], TARGET)
  } else {
    run(['remote', 'set-url', 'origin', UPSTREAM_METADATA.repository], TARGET)
  }
  process.stdout.write(`Fetching ${UPSTREAM_METADATA.name} ${UPSTREAM_METADATA.version} (${UPSTREAM_METADATA.commit}) into ${toRelative(TARGET)}...\n`)
  run(['fetch', '--depth', '1', 'origin', UPSTREAM_METADATA.commit], TARGET)
  run(['checkout', '--detach', '--force', UPSTREAM_METADATA.commit], TARGET)
  const head = git(['rev-parse', 'HEAD'], TARGET)
  if (head.status !== 0 || head.stdout.trim() !== UPSTREAM_METADATA.commit) {
    throw new Error(`fetch-upstream: checkout did not land on ${UPSTREAM_METADATA.commit}`)
  }
  process.stdout.write(`Upstream checkout ready at ${UPSTREAM_METADATA.commit}.\n`)
  return 0
}

function toRelative(path: string): string {
  return relative(REPO_ROOT, path).split('\\').join('/')
}

function isEntrypoint(): boolean {
  const invoked = process.argv[1]
  if (invoked === undefined) return false
  try {
    return realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntrypoint()) {
  try {
    process.exitCode = main()
  } catch (error) {
    process.stderr.write(`fetch-upstream: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
