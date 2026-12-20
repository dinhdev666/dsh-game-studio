/**
 * Opt-in structured audit trail for guard decisions.
 *
 * Interface: `features.guard_audit: on` in project.yaml or the
 * `DSH_GAME_STUDIO_GUARD_AUDIT` environment variable (`1/true/on` enables,
 * `0/false/off` disables). The default is off.
 *
 * Events are JSON Lines at production/session-logs/guard-audit.jsonl. Shell
 * commands are represented by a digest and length, never the command text;
 * summaries are fixed guard labels. The current file is bounded and rotated
 * once to `guard-audit.jsonl.1`. Logging failures never affect a tool call.
 */

import { createHash } from 'node:crypto'
import { appendFileSync, lstatSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { scalarAt } from '../config/yaml.js'
import { cachedStudioConfig } from './config-cache.js'
import { canonicalTarget, isPathWithin, type StudioWorkspace } from './workspace.js'

export const GUARD_AUDIT_RELATIVE = 'production/session-logs/guard-audit.jsonl'
export const GUARD_AUDIT_MAX_BYTES = 256 * 1024
export const GUARD_AUDIT_ENV = 'DSH_GAME_STUDIO_GUARD_AUDIT'

export type GuardAuditDecision = 'allow' | 'deny' | 'warn'

export interface GuardAuditSettings {
  readonly enabled: boolean
  readonly maxBytes: number
  readonly source: 'environment' | 'project.yaml' | 'default'
}

export interface GuardAuditEvent {
  readonly tool: string
  readonly decision: GuardAuditDecision
  readonly code: string
  readonly summary: string
  readonly commandDigest?: string
  readonly commandLength?: number
}

export interface GuardAuditOptions {
  readonly now?: Date
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly maxBytes?: number
}

const ON_VALUES = new Set(['1', 'true', 'on', 'yes'])
const OFF_VALUES = new Set(['0', 'false', 'off', 'no'])

function envSwitch(env: Readonly<Record<string, string | undefined>>): boolean | undefined {
  const raw = env[GUARD_AUDIT_ENV]
  if (raw === undefined) return undefined
  const value = raw.trim().toLowerCase()
  if (ON_VALUES.has(value)) return true
  if (OFF_VALUES.has(value)) return false
  return undefined
}

/** Resolve the opt-in audit switch with environment priority over project config. */
export function guardAuditSettings(
  root: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): GuardAuditSettings {
  const fromEnv = envSwitch(env)
  if (fromEnv !== undefined) return { enabled: fromEnv, maxBytes: GUARD_AUDIT_MAX_BYTES, source: 'environment' }
  try {
    const config = cachedStudioConfig(root)
    const raw = scalarAt(config.base.data, 'features.guard_audit')?.trim().toLowerCase()
    if (raw !== undefined && ON_VALUES.has(raw)) {
      return { enabled: true, maxBytes: GUARD_AUDIT_MAX_BYTES, source: 'project.yaml' }
    }
    if (raw !== undefined && OFF_VALUES.has(raw)) {
      return { enabled: false, maxBytes: GUARD_AUDIT_MAX_BYTES, source: 'project.yaml' }
    }
  } catch {
    // A malformed config keeps the documented default (disabled).
  }
  return { enabled: false, maxBytes: GUARD_AUDIT_MAX_BYTES, source: 'default' }
}

/** Stable, non-reversible command fingerprint for audit correlation. */
export function guardAuditDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

function clean(value: string, limit = 200): string {
  return value.replace(/[\r\n]+/gu, ' ').trim().slice(0, limit)
}

function safeAuditPath(workspace: StudioWorkspace): string | undefined {
  const segments = GUARD_AUDIT_RELATIVE.split('/')
  let current = workspace.root
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment)
    let info
    try {
      info = lstatSync(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      return undefined
    }
    if (info.isSymbolicLink()) return undefined
    if (index < segments.length - 1 && !info.isDirectory()) return undefined
    if (index === segments.length - 1 && !info.isFile()) return undefined
  }
  const canonicalRoot = canonicalTarget(workspace.root)
  const canonicalPath = canonicalTarget(current)
  return isPathWithin(canonicalRoot, canonicalPath) ? current : undefined
}

function rotateIfNeeded(path: string, lineBytes: number, maxBytes: number): void {
  let size = 0
  try {
    size = statSync(path).size
  } catch {
    return
  }
  if (size + lineBytes <= maxBytes) return
  const backup = `${path}.1`
  try {
    rmSync(backup, { force: true })
  } catch {
    // A stale backup may still be replaceable by rename below.
  }
  renameSync(path, backup)
}

/**
 * Append one guard decision event when the audit trail is enabled. Every
 * failure is contained so auditing can never block a tool call.
 */
export function recordGuardDecision(
  workspace: StudioWorkspace,
  event: GuardAuditEvent,
  options: GuardAuditOptions = {},
): void {
  try {
    const settings = guardAuditSettings(workspace.root, options.env ?? process.env)
    if (!settings.enabled) return
    const now = options.now ?? new Date()
    const record: Record<string, string | number> = {
      ts: now.toISOString(),
      tool: clean(event.tool, 80),
      decision: event.decision,
      code: clean(event.code, 80),
      summary: clean(event.summary),
    }
    if (event.commandDigest !== undefined) record.commandDigest = clean(event.commandDigest, 64)
    if (event.commandLength !== undefined && Number.isFinite(event.commandLength)) {
      record.commandLength = Math.max(0, Math.trunc(event.commandLength))
    }
    const line = `${JSON.stringify(record)}\n`
    const maxBytes = options.maxBytes ?? settings.maxBytes
    const path = safeAuditPath(workspace)
    if (path === undefined) return
    mkdirSync(dirname(path), { recursive: true })
    rotateIfNeeded(path, Buffer.byteLength(line, 'utf8'), maxBytes)
    appendFileSync(path, line, 'utf8')
  } catch {
    // Best effort: an unwritable audit path must not change a guarded decision.
  }
}
