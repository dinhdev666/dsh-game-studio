/**
 * Workspace discovery for hooks.
 *
 * A hook is active only for a working directory whose
 * `.dsh/game-studio.json` marker is valid. No directory is ever created here.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { HookAgentLike, HookSessionLike, HooksHost, WorkingDirectoryLike } from './types.js'

export const STUDIO_MARKER_RELATIVE = '.dsh/game-studio.json'
export const STUDIO_RULES_RELATIVE = '.dsh/rules'
export const STUDIO_AUDIT_RELATIVE = 'production/session-logs/agent-audit.log'

export interface StudioWorkspace {
  /** Absolute project root as addressed by the session or tool call. */
  readonly root: string
  /** Symlink-resolved project root used for containment checks. */
  readonly realRoot: string
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Resolve a service directly, from an agent scope, or through Cordis `get`. */
export function resolveService<T>(host: HooksHost, agent: HookAgentLike | undefined, name: string): T | undefined {
  const candidates: unknown[] = []
  if (agent?.ctx !== undefined) candidates.push(agent.ctx)
  candidates.push(host)
  for (const candidate of candidates) {
    const record = asRecord(candidate)
    if (record === undefined) continue
    try {
      const direct = record[name]
      if (direct !== undefined && direct !== null) return direct as T
    } catch {
      // A getter may fail while the owning scope is unwinding.
    }
    const get = record.get
    if (typeof get === 'function') {
      try {
        const value = (get as (key: string) => unknown).call(candidate, name)
        if (value !== undefined && value !== null) return value as T
      } catch {
        // Optional service lookup must never break a tool call.
      }
    }
  }
  return undefined
}

function workingDirectoryService(host: HooksHost, agent: HookAgentLike | undefined): WorkingDirectoryLike | undefined {
  const service = resolveService<WorkingDirectoryLike>(host, agent, 'workingDirectory')
  return service !== undefined && typeof service.get === 'function' ? service : undefined
}

function sessionCwd(session: unknown): string | undefined {
  const record = asRecord(session)
  if (record === undefined) return undefined
  const header = asRecord(record.header)
  return nonEmptyString(header?.cwd) ?? nonEmptyString(record.cwd)
}

function effectiveCwd(host: HooksHost, session: unknown, agent: HookAgentLike | undefined): string | undefined {
  if (session === undefined || session === null) return undefined
  const service = workingDirectoryService(host, agent)
  if (service !== undefined) {
    try {
      const value = service.get(session)
      if (nonEmptyString(value) !== undefined) return value
    } catch {
      // Fall back to the durable header only when the service cannot answer.
    }
  }
  return sessionCwd(session)
}

export function canonicalPath(path: string): string {
  const absolute = resolve(path)
  try {
    return realpathSync.native(absolute)
  } catch {
    return absolute
  }
}

/** True only when the marker is a readable file with the studio identity. */
export function isInitializedStudio(root: string): boolean {
  try {
    const marker = join(root, STUDIO_MARKER_RELATIVE)
    if (!statSync(marker).isFile()) return false
    const parsed = asRecord(JSON.parse(readFileSync(marker, 'utf8')))
    return parsed?.name === 'dsh-game-studio' && typeof parsed.version === 'string' && parsed.version.length > 0
  } catch {
    return false
  }
}

/** Build the workspace descriptor for an existing directory, or undefined when not initialized. */
export function workspaceAt(directory: string): StudioWorkspace | undefined {
  if (directory.length === 0) return undefined
  const root = isAbsolute(directory) ? resolve(directory) : resolve(directory)
  if (!existsSync(root)) return undefined
  if (!isInitializedStudio(root)) return undefined
  return { root, realRoot: canonicalPath(root) }
}

export function workspaceForSession(
  host: HooksHost,
  session: unknown,
  agent?: HookAgentLike,
): StudioWorkspace | undefined {
  const cwd = effectiveCwd(host, session, agent)
  return cwd === undefined ? undefined : workspaceAt(cwd)
}

export function workspaceForAgent(host: HooksHost, agent: HookAgentLike | undefined): StudioWorkspace | undefined {
  if (agent === undefined) return undefined
  return workspaceForSession(host, agent.session, agent)
}

/** Project-relative POSIX path, or undefined when the candidate is outside the workspace. */
export function relativeToWorkspace(workspace: StudioWorkspace, candidate: string): string | undefined {
  const absolute = resolve(candidate)
  const pairs: Array<readonly [string, string]> = [
    [workspace.realRoot, canonicalPath(absolute)],
    [workspace.root, absolute],
  ]
  for (const [root, path] of pairs) {
    const rel = relative(root, path)
    if (rel === '') return ''
    if (!rel.startsWith('..') && !isAbsolute(rel)) return rel.split('\\').join('/')
  }
  return undefined
}

/** Resolve a tool-supplied path against the workspace root. */
export function resolveInWorkspace(workspace: StudioWorkspace, path: string, base = workspace.root): string {
  return isAbsolute(path) ? resolve(path) : resolve(base, path)
}

/** Resolve an agent id for audit records. */
export function agentId(agent: HookAgentLike | undefined): string {
  return nonEmptyString(agent?.id) ?? nonEmptyString(agent?.session?.id) ?? 'unknown'
}

export function sanitizeLogField(value: string): string {
  return value.replace(/[\r\n|]+/g, ' ').trim().slice(0, 200)
}

export function formatAuditTimestamp(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(date.getFullYear())}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** Best-effort append; callers contain any failure. */
export function appendAgentAudit(workspace: StudioWorkspace, date: Date, sessionId: string, event: string): void {
  const path = join(workspace.root, STUDIO_AUDIT_RELATIVE)
  mkdirSync(join(workspace.root, 'production', 'session-logs'), { recursive: true })
  const line = `${formatAuditTimestamp(date)} | ${sanitizeLogField(sessionId)} | ${sanitizeLogField(event)}\n`
  appendFileSync(path, line, 'utf8')
}

export function sessionFromPayload(payload: unknown): { agent?: HookAgentLike; source?: string } {
  const record = asRecord(payload)
  const agent = asRecord(record?.agent) as HookAgentLike | undefined
  return {
    ...(agent === undefined ? {} : { agent }),
    ...(nonEmptyString(record?.source) === undefined ? {} : { source: nonEmptyString(record?.source) as string }),
  }
}

export function agentFromPayload(payload: unknown): HookAgentLike | undefined {
  return asRecord(asRecord(payload)?.agent) as HookAgentLike | undefined
}

export function sessionLike(value: unknown): HookSessionLike | undefined {
  return asRecord(value) as HookSessionLike | undefined
}
