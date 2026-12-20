/**
 * Workspace discovery for hooks.
 *
 * A hook is active only for a working directory whose
 * `.dsh/game-studio.json` marker is valid. No directory is ever created here.
 */

import { appendFileSync, existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { STUDIO_MARKER, STUDIO_RULES_RELATIVE as STUDIO_RULES_DIR } from '../paths.js'
import { inspectStudioMarker } from '../workspace/init.js'
import type { HookAgentLike, HooksHost, WorkingDirectoryLike } from './types.js'

export const STUDIO_MARKER_RELATIVE = STUDIO_MARKER
export const STUDIO_RULES_RELATIVE = STUDIO_RULES_DIR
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

function canonicalTargetDepth(path: string, depth: number): string {
  const absolute = resolve(path)
  try {
    return realpathSync.native(absolute)
  } catch {
    // Fall through to the nearest existing ancestor so a missing final
    // component cannot hide a symlinked parent that escapes the root.
  }
  if (depth > 32) return absolute
  const tail: string[] = []
  let current = absolute
  for (;;) {
    try {
      lstatSync(current)
      break
    } catch {
      const parent = dirname(current)
      if (parent === current) return absolute
      tail.unshift(basename(current))
      current = parent
    }
  }
  try {
    const real = realpathSync.native(current)
    return tail.length === 0 ? real : join(real, ...tail)
  } catch {
    // The existing component is a dangling symlink: follow its link text.
    try {
      const link = readlinkSync(current)
      const resolved = isAbsolute(link) ? link : resolve(dirname(current), link)
      return canonicalTargetDepth(tail.length === 0 ? resolved : join(resolved, ...tail), depth + 1)
    } catch {
      return absolute
    }
  }
}

/**
 * Resolve a target to its real path. Existing targets use `realpath`; missing
 * final components are resolved through their nearest existing ancestor, and
 * dangling symlinks follow their link text.
 */
export function canonicalTarget(path: string): string {
  return canonicalTargetDepth(path, 0)
}

/** Relative path inside root using segment boundaries, or undefined when outside. */
export function relativeWithin(root: string, candidate: string): string | undefined {
  const rel = relative(root, candidate)
  if (rel === '') return ''
  if (rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(rel)) return undefined
  return rel.split(/[\\/]/u).join('/')
}

/** True when candidate is root itself or a descendant on a path-segment boundary. */
export function isPathWithin(root: string, candidate: string): boolean {
  return relativeWithin(root, candidate) !== undefined
}

/** True only when the marker is a readable file with the studio identity. */
export function isInitializedStudio(root: string): boolean {
  return inspectStudioMarker(root).marker !== undefined
}

/** Build the workspace descriptor for an existing directory, or undefined when not initialized. */
export function workspaceAt(directory: string): StudioWorkspace | undefined {
  if (directory.length === 0) return undefined
  const root = resolve(directory)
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
  const canonical = canonicalTarget(absolute)
  for (const root of new Set([canonicalTarget(workspace.root), workspace.realRoot])) {
    const rel = relativeWithin(root, canonical)
    if (rel !== undefined) return rel
  }
  return undefined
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
