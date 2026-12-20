/**
 * Cached, non-blocking plugin update notice.
 *
 * Upstream checks a GitHub release cache at most once a day and never waits
 * for the network. The same contract is kept here, for DSH Game Studio's own
 * repository. `updates.check: false` (local then project) and CI disable it.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { scalarAt } from '../config/yaml.js'
import { cachedStudioConfig, preferenceSources } from './config-cache.js'

export const UPDATE_REPOSITORY = 'dinhdev666/dsh-game-studio'
export const UPDATE_CHECK_INTERVAL_SECONDS = 86400

export interface UpdateOptions {
  readonly currentVersion: string
  readonly repository?: string
  readonly cacheDir?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly now?: () => number
  readonly fetchImpl?: typeof fetch
  readonly allowNetwork?: boolean
}

interface UpdateCache {
  readonly checked: number
  readonly latest: string
  readonly error?: string
}

function cacheFile(options: UpdateOptions): string {
  if (options.cacheDir !== undefined) return join(options.cacheDir, 'latest-release.json')
  const xdg = options.env?.XDG_CACHE_HOME
  const base = xdg !== undefined && xdg.length > 0 ? xdg : join(homedir(), '.cache')
  return join(base, 'dsh-game-studio', 'latest-release.json')
}

/** True unless updates.check is false in local or project config, or CI is set. */
export function updatesEnabled(root: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.CI !== undefined && env.CI.length > 0) return false
  try {
    const config = cachedStudioConfig(root)
    for (const source of preferenceSources(config)) {
      if (source?.exists !== true) continue
      const value = scalarAt(source.data, 'updates.check')
      if (value === 'false') return false
      if (value === 'true') return true
    }
  } catch {
    // A malformed config falls through to the default preference.
  }
  return true
}

function readCache(path: string): Partial<UpdateCache> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>
      return {
        checked: typeof record.checked === 'number' && Number.isFinite(record.checked) ? record.checked : 0,
        latest: typeof record.latest === 'string' ? record.latest : '',
        ...(typeof record.error === 'string' ? { error: record.error } : {}),
      }
    }
  } catch {
    // Missing or unreadable cache behaves as never checked.
  }
  return { checked: 0, latest: '' }
}

/** Strict x.y.z comparison; suffixes such as -dev are ignored. */
export function isNewerVersion(candidate: string, current: string): boolean {
  const parse = (value: string): [number, number, number] | undefined => {
    const core = value.replace(/^v/u, '').split('-')[0] ?? ''
    const parts = core.split('.')
    if (parts.length !== 3 || parts.some((part) => !/^[0-9]+$/u.test(part))) return undefined
    return [Number(parts[0]), Number(parts[1]), Number(parts[2])]
  }
  const a = parse(candidate)
  const b = parse(current)
  if (a === undefined || b === undefined) return false
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) > (b[index] ?? 0)) return true
    if ((a[index] ?? 0) < (b[index] ?? 0)) return false
  }
  return false
}

const pending = new Set<string>()

function scheduleRefresh(path: string, options: UpdateOptions): void {
  if (options.allowNetwork === false || pending.has(path)) return
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') return
  pending.add(path)
  const repository = options.repository ?? UPDATE_REPOSITORY
  const now = options.now ?? (() => Math.floor(Date.now() / 1000))
  const old = readCache(path)
  void Promise.resolve().then(async () => {
    let latest = old.latest ?? ''
    let error: string | undefined
    try {
      const response = await fetchImpl(`https://api.github.com/repos/${repository}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-game-studio' },
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = (await response.json()) as { tag_name?: unknown }
      const tag = typeof data.tag_name === 'string' ? data.tag_name.replace(/^v/u, '') : ''
      if (/^[0-9]+\.[0-9]+\.[0-9]+$/u.test(tag)) latest = tag
      else error = 'no release tag in the answer'
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'request failed'
    }
    try {
      mkdirSync(dirname(path), { recursive: true })
      const cache: UpdateCache = { checked: now(), latest, ...(error === undefined ? {} : { error }) }
      writeFileSync(path, `${JSON.stringify(cache, null, 2)}\n`, 'utf8')
    } catch {
      // Cache write failures are best effort.
    }
  }).catch(() => undefined).finally(() => { pending.delete(path) })
}

/**
 * Return a one-line notice when the cached latest release is newer. A missing
 * or stale cache schedules one background refresh when networking is allowed;
 * this function itself never waits for the network.
 */
export function updateNotice(root: string, options: UpdateOptions): string {
  if (!updatesEnabled(root, options.env ?? process.env)) return ''
  const path = cacheFile(options)
  const cache = readCache(path)
  const now = options.now ?? (() => Math.floor(Date.now() / 1000))
  const checked = cache.checked ?? 0
  const current = now()
  if ((checked === 0 || current - checked >= UPDATE_CHECK_INTERVAL_SECONDS || checked > current) && options.allowNetwork !== false) {
    scheduleRefresh(path, options)
  }
  if (cache.latest !== undefined && cache.latest.length > 0 && isNewerVersion(cache.latest, options.currentVersion)) {
    const repository = options.repository ?? UPDATE_REPOSITORY
    return `Update: DSH Game Studio ${cache.latest} is out (this project has ${options.currentVersion}). What changed and how to upgrade: https://github.com/${repository}/releases/latest — to stop this notice: /project-settings --local updates.check=false`
  }
  return ''
}

/** Reset internal pending set for deterministic tests. */
export function resetUpdateRefreshState(): void {
  pending.clear()
}

/** Synchronous refresh helper for the CLI; returns the cache state after the attempt. */
export async function refreshUpdateCache(options: UpdateOptions): Promise<UpdateCache> {
  const path = cacheFile(options)
  const repository = options.repository ?? UPDATE_REPOSITORY
  const now = options.now ?? (() => Math.floor(Date.now() / 1000))
  const old = readCache(path)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  let latest = old.latest ?? ''
  let error: string | undefined
  try {
    if (typeof fetchImpl !== 'function') throw new Error('fetch unavailable')
    const response = await fetchImpl(`https://api.github.com/repos/${repository}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-game-studio' },
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as { tag_name?: unknown }
    const tag = typeof data.tag_name === 'string' ? data.tag_name.replace(/^v/u, '') : ''
    if (/^[0-9]+\.[0-9]+\.[0-9]+$/u.test(tag)) latest = tag
    else error = 'no release tag in the answer'
  } catch (caught) {
    error = caught instanceof Error ? caught.message : 'request failed'
  }
  const cache: UpdateCache = { checked: now(), latest, ...(error === undefined ? {} : { error }) }
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify(cache, null, 2)}\n`, 'utf8')
  } catch {
    // Best effort.
  }
  return cache
}

/** Read cache only; exposed for CLI display and tests. */
export function readUpdateCache(options: UpdateOptions): UpdateCache {
  const value = readCache(cacheFile(options))
  return { checked: value.checked ?? 0, latest: value.latest ?? '', ...(value.error === undefined ? {} : { error: value.error }) }
}

/** True when a cache file already exists. */
export function hasUpdateCache(options: UpdateOptions): boolean {
  return existsSync(cacheFile(options))
}
