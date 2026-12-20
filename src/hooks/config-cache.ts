/**
 * Hook-side configuration cache and preference precedence.
 *
 * Configuration is read once per file version and reused across guarded tool
 * calls. Invalidating on mtime/ctime/size keeps edits visible, and local
 * overrides only participate when the documented `project.yaml` base exists.
 */

import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadStudioConfig, type StudioProjectConfig } from '../config/studio-config.js'
import type { ParsedYaml } from '../config/yaml.js'

interface CachedConfig {
  readonly key: string
  readonly config: StudioProjectConfig
}

const CONFIG_CACHE_LIMIT = 16
const configCache = new Map<string, CachedConfig>()

function fileVersion(path: string): string {
  try {
    const stats = statSync(path, { bigint: true })
    return `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`
  } catch {
    return 'missing'
  }
}

function configKey(root: string): string {
  return `${fileVersion(join(root, 'project.yaml'))}|${fileVersion(join(root, 'project.local.yaml'))}`
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze((value as Record<PropertyKey, unknown>)[key])
  }
  return value
}

/** Load a project config, reusing the parsed snapshot until a file changes. */
export function cachedStudioConfig(root: string): StudioProjectConfig {
  const absolute = resolve(root)
  const key = configKey(absolute)
  const cached = configCache.get(absolute)
  if (cached !== undefined && cached.key === key) return cached.config
  // The cached snapshot is shared across hook calls and callers; freeze it so
  // one call cannot mutate what another observes.
  const config = deepFreeze(loadStudioConfig(absolute))
  if (configCache.size >= CONFIG_CACHE_LIMIT) {
    const oldest = configCache.keys().next().value
    if (oldest !== undefined) configCache.delete(oldest)
  }
  configCache.set(absolute, { key, config })
  return config
}

/** Drop cached configuration snapshots; intended for tests and diagnostics. */
export function clearHookConfigCache(): void {
  configCache.clear()
}

/**
 * Preference sources in precedence order. An orphan `project.local.yaml`
 * never participates because the documented contract ignores it without a
 * `project.yaml` base.
 */
export function preferenceSources(config: StudioProjectConfig): readonly ParsedYaml[] {
  if (config.local?.exists === true && config.base.exists) return [config.local, config.base]
  return [config.base]
}
