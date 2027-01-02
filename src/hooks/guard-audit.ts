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
import { readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { scalarAt } from '../config/yaml.js'
import { cachedStudioConfig } from './config-cache.js'
import { ensureSafeDirectoryUnder, safeAppendUnder, safePathUnder } from './safe-fs.js'
import type { StudioWorkspace } from './workspace.js'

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

export interface GuardAuditSummaryEntry {
  readonly ts: string
  readonly tool: string
  readonly decision: GuardAuditDecision
  readonly code: string
  readonly summary: string
  readonly commandDigest?: string
  readonly commandLength?: number
}

export interface GuardAuditSummaryReport {
  readonly root: string
  readonly path: string
  readonly exists: boolean
  readonly total: number
  readonly valid: number
  readonly malformed: number
  readonly byDecision: Readonly<Record<GuardAuditDecision, number>>
  readonly byCode: Readonly<Record<string, number>>
  readonly recent: readonly GuardAuditSummaryEntry[]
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
    const path = safePathUnder(workspace.root, GUARD_AUDIT_RELATIVE, 'file')
    ensureSafeDirectoryUnder(workspace.root, dirname(GUARD_AUDIT_RELATIVE))
    rotateIfNeeded(path, Buffer.byteLength(line, 'utf8'), maxBytes)
    safeAppendUnder(workspace.root, GUARD_AUDIT_RELATIVE, line)
  } catch {
    // Best effort: an unwritable audit path must not change a guarded decision.
  }
}

function parseSummaryEntry(value: unknown): GuardAuditSummaryEntry | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (
    typeof record.ts !== 'string' || record.ts.length === 0
    || typeof record.tool !== 'string' || record.tool.length === 0
    || (record.decision !== 'allow' && record.decision !== 'deny' && record.decision !== 'warn')
    || typeof record.code !== 'string' || record.code.length === 0
    || typeof record.summary !== 'string'
  ) return undefined
  return {
    ts: record.ts,
    tool: record.tool,
    decision: record.decision,
    code: record.code,
    summary: record.summary,
    ...(typeof record.commandDigest === 'string' ? { commandDigest: record.commandDigest } : {}),
    ...(typeof record.commandLength === 'number' && Number.isFinite(record.commandLength) ? { commandLength: record.commandLength } : {}),
  }
}

/** Read and summarize guard audit JSON Lines without exposing raw commands. */
export function summarizeGuardAudit(rootInput: string, options: { readonly limit?: number } = {}): GuardAuditSummaryReport {
  const root = rootInput
  const path = safePathUnder(root, GUARD_AUDIT_RELATIVE, 'file')
  const byDecision: Record<GuardAuditDecision, number> = { allow: 0, deny: 0, warn: 0 }
  const byCode = Object.create(null) as Record<string, number>
  const entries: GuardAuditSummaryEntry[] = []
  let raw = ''
  let exists = false
  try {
    raw = readFileSync(path, 'utf8')
    exists = true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  let total = 0
  let malformed = 0
  if (exists) {
    for (const line of raw.split(/\r?\n/u)) {
      if (line.trim().length === 0) continue
      total += 1
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        malformed += 1
        continue
      }
      const entry = parseSummaryEntry(parsed)
      if (entry === undefined) {
        malformed += 1
        continue
      }
      entries.push(entry)
      byDecision[entry.decision] += 1
      byCode[entry.code] = (byCode[entry.code] ?? 0) + 1
    }
  }
  const limit = Math.max(0, Math.trunc(options.limit ?? 10))
  return {
    root,
    path,
    exists,
    total,
    valid: entries.length,
    malformed,
    byDecision,
    byCode,
    recent: entries.slice(Math.max(0, entries.length - limit)),
  }
}

export function formatGuardAuditSummary(report: GuardAuditSummaryReport): string {
  if (!report.exists) return `Guard audit: no log at ${report.path}\n`
  const lines = [
    `Guard audit: ${report.valid} valid record(s), ${report.malformed} malformed (${report.total} total)`,
    `Log: ${report.path}`,
    `Decisions: allow=${report.byDecision.allow} deny=${report.byDecision.deny} warn=${report.byDecision.warn}`,
  ]
  const codes = Object.entries(report.byCode).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  lines.push(`Codes: ${codes.length === 0 ? 'none' : codes.map(([code, count]) => `${code}=${count}`).join(' ')}`)
  if (report.recent.length > 0) {
    lines.push('Recent:')
    for (const entry of report.recent) {
      lines.push(`  ${entry.ts} ${entry.tool} ${entry.decision} ${entry.code} ${entry.summary}`)
    }
  }
  return `${lines.join('\n')}\n`
}
