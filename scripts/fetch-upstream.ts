#!/usr/bin/env tsx
/**
 * Fetch all pinned reference checkouts into the ignored refers/ directory.
 *
 * The catalog generator and its drift check require this checkout. CI uses
 * this script so the upstream URL and commit stay in scripts/lib/upstream-meta.ts.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REFERENCE_METADATA, UPSTREAM_METADATA } from './lib/upstream-meta.js'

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

export function fetchOne(target: string, metadata: { readonly name: string; readonly version: string; readonly commit: string; readonly repository: string }, sentinel: string): void {
  if (existsSync(join(target, sentinel))) {
    const head = git(['rev-parse', 'HEAD'], target)
    if (head.status === 0 && head.stdout.trim() === metadata.commit) {
      const status = git(['status', '--porcelain', '--untracked-files=all'], target)
      if (status.status === 0 && status.stdout.trim().length === 0) {
        process.stdout.write(`${metadata.name} checkout is already at ${metadata.version} (${metadata.commit}).\n`)
        return
      }
      process.stdout.write(`Cleaning dirty ${metadata.name} checkout at ${metadata.commit}...\n`)
      run(['reset', '--hard', metadata.commit], target)
      run(['clean', '-fdx'], target)
      const restored = git(['status', '--porcelain', '--untracked-files=all'], target)
      if (restored.status !== 0 || restored.stdout.trim().length > 0) {
        throw new Error(`fetch-upstream: could not clean ${toRelative(target)}`)
      }
      process.stdout.write(`${metadata.name} checkout restored to ${metadata.version} (${metadata.commit}).\n`)
      return
    }
  }
  mkdirSync(dirname(target), { recursive: true })
  if (!existsSync(join(target, '.git'))) {
    if (existsSync(target)) throw new Error(`fetch-upstream: ${toRelative(target)} exists but is not a Git checkout`)
    run(['init', '--quiet', target], REPO_ROOT)
    run(['remote', 'add', 'origin', metadata.repository], target)
  } else {
    run(['remote', 'set-url', 'origin', metadata.repository], target)
  }
  process.stdout.write(`Fetching ${metadata.name} ${metadata.version} (${metadata.commit}) into ${toRelative(target)}...\n`)
  run(['fetch', '--depth', '1', 'origin', metadata.commit], target)
  run(['checkout', '--detach', '--force', metadata.commit], target)
  run(['clean', '-fdx'], target)
  const head = git(['rev-parse', 'HEAD'], target)
  if (head.status !== 0 || head.stdout.trim() !== metadata.commit) {
    throw new Error(`fetch-upstream: checkout did not land on ${metadata.commit}`)
  }
  process.stdout.write(`${metadata.name} checkout ready at ${metadata.commit}.\n`)
}

export function main(): number {
  fetchOne(TARGET, UPSTREAM_METADATA, join('.claude', 'skills'))
  for (const reference of REFERENCE_METADATA) {
    const sentinel = reference.name === 'opengame' ? join('skills-v2', 'game', 'SKILL.md') : join('skills')
    fetchOne(join(REPO_ROOT, 'refers', reference.name), reference, sentinel)
  }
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
