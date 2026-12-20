import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import {
  GUARD_AUDIT_ENV,
  GUARD_AUDIT_MAX_BYTES,
  GUARD_AUDIT_RELATIVE,
  guardAuditDigest,
  guardAuditSettings,
  recordGuardDecision,
  registerStudioHooks,
  type HookAgentLike,
  type HookListener,
  type HookPreToolDecision,
  type HooksHost,
} from '../src/hooks/index.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function put(root: string, relativePath: string, content: string): string {
  const path = join(root, relativePath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
  return path
}

function project(): string {
  const root = temporary.temp('dsh-game-studio-audit-')
  put(root, '.dsh/game-studio.json', JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
  return root
}

function setup(root: string): { agent: HookAgentLike; pre: (name: string, args: unknown) => Promise<HookPreToolDecision> } {
  const listeners = new Map<string, HookListener>()
  const host: HooksHost = {
    on(event, listener) {
      listeners.set(event, listener)
      return () => { listeners.delete(event) }
    },
    logger: { warn: () => {} },
    workingDirectory: { get: session => (session as { header?: { cwd?: string } }).header?.cwd },
  }
  registerStudioHooks(host)
  const agent: HookAgentLike = { id: 'session-1', session: { id: 'session-1', header: { cwd: root } } }
  const pre = async (name: string, args: unknown): Promise<HookPreToolDecision> => {
    const listener = listeners.get('tools/pre-execute')
    assert.ok(listener)
    return (listener as (exec: unknown, next: () => Promise<HookPreToolDecision>) => Promise<HookPreToolDecision>)(
      { name, arguments: args, agent, token: Symbol(name) },
      async () => ({ kind: 'allow' }),
    )
  }
  return { agent, pre }
}

interface AuditEvent {
  readonly ts: string
  readonly tool: string
  readonly decision: string
  readonly code: string
  readonly summary: string
  readonly commandDigest?: string
  readonly commandLength?: number
}

function events(root: string): AuditEvent[] {
  const path = join(root, GUARD_AUDIT_RELATIVE)
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split('\n').filter(line => line.length > 0).map(line => JSON.parse(line) as AuditEvent)
}

describe('FEAT-04 guard decision audit trail', () => {
  it('is disabled by default and controlled by the raw config key or environment', () => {
    const root = project()
    assert.equal(guardAuditSettings(root, {}).enabled, false)
    assert.equal(guardAuditSettings(root, { [GUARD_AUDIT_ENV]: '1' }).enabled, true)
    assert.equal(guardAuditSettings(root, { [GUARD_AUDIT_ENV]: 'off' }).enabled, false)
    assert.equal(guardAuditSettings(root, { [GUARD_AUDIT_ENV]: 'maybe' }).enabled, false)

    put(root, 'project.local.yaml', 'features:\n  guard_audit: on\n')
    assert.equal(guardAuditSettings(root, {}).enabled, false, 'orphan local overrides are ignored')

    put(root, 'project.yaml', 'features:\n  guard_audit: on\n')
    assert.equal(guardAuditSettings(root, {}).enabled, true)
    assert.equal(guardAuditSettings(root, { [GUARD_AUDIT_ENV]: '0' }).enabled, false)
  })

  it('logs stable codes for deny and allow without command or secret contents', async () => {
    const root = project()
    put(root, 'project.yaml', 'features:\n  guard_audit: on\n')
    put(root, '.env', 'TOKEN=hidden-secret\n')
    const { pre } = setup(root)
    const command = 'git push --force origin main # TOKEN=hidden-secret'
    const denied = await pre('bash', { command })
    assert.equal(denied.kind, 'deny')
    const allowed = await pre('bash', { command: 'git status' })
    assert.equal(allowed.kind, 'allow')
    const secretRead = await pre('read', { file_path: '.env' })
    assert.equal(secretRead.kind, 'deny')

    const log = readFileSync(join(root, GUARD_AUDIT_RELATIVE), 'utf8')
    assert.doesNotMatch(log, /TOKEN=hidden-secret/u)
    assert.doesNotMatch(log, /hidden-secret/u)
    const recorded = events(root)
    assert.equal(recorded.length, 3)
    const denyEvent = recorded.find(event => event.code === 'STUDIO_GIT_FORCE_PUSH')
    assert.ok(denyEvent)
    assert.equal(denyEvent?.decision, 'deny')
    assert.equal(denyEvent?.tool, 'bash')
    assert.equal(denyEvent?.commandDigest, guardAuditDigest(command))
    assert.equal(denyEvent?.commandLength, command.length)
    assert.match(denyEvent?.summary ?? '', /force push/u)
    assert.ok(recorded.some(event => event.decision === 'allow' && event.code === 'STUDIO_GUARD_ALLOW'))
    assert.ok(recorded.some(event => event.code === 'STUDIO_SECRET_FILE'))
    for (const event of recorded) assert.match(event.ts, /^\d{4}-\d{2}-\d{2}T/u)
  })

  it('rotates within a bounded size and contains logging failures', async () => {
    const root = project()
    put(root, 'project.yaml', 'features:\n  guard_audit: on\n')
    const workspace = { root, realRoot: root }
    for (let index = 0; index < 80; index += 1) {
      recordGuardDecision(workspace, {
        tool: 'bash',
        decision: 'deny',
        code: 'STUDIO_TEST',
        summary: `event ${index} ${'x'.repeat(120)}`,
      }, { now: new Date(2026, 11, 20, 12, 0, index % 60), maxBytes: 512 })
    }
    const path = join(root, GUARD_AUDIT_RELATIVE)
    assert.ok(statSync(path).size <= 512)
    assert.equal(existsSync(`${path}.1`), true)
    assert.ok(statSync(`${path}.1`).size <= GUARD_AUDIT_MAX_BYTES)

    const broken = project()
    put(broken, 'production/session-logs', 'not a directory')
    assert.doesNotThrow(() => recordGuardDecision({ root: broken, realRoot: broken }, {
      tool: 'bash',
      decision: 'deny',
      code: 'STUDIO_TEST',
      summary: 'blocked',
    }))
    const { pre } = setup(broken)
    const denied = await pre('bash', { command: 'git push --force origin main' })
    assert.equal(denied.kind, 'deny')
  })

  it('does not follow symlinked audit directories or log targets', () => {
    const root = project()
    put(root, 'project.yaml', 'features:\n  guard_audit: on\n')
    const outside = temporary.temp('dsh-game-studio-audit-outside-')
    const sentinel = join(outside, 'sentinel.log')
    writeFileSync(sentinel, 'keep\n')
    symlinkSync(outside, join(root, 'production'), 'dir')
    recordGuardDecision({ root, realRoot: root }, {
      tool: 'bash', decision: 'deny', code: 'STUDIO_TEST', summary: 'blocked',
    })
    assert.equal(readFileSync(sentinel, 'utf8'), 'keep\n')
    assert.equal(existsSync(join(outside, 'session-logs', 'guard-audit.jsonl')), false)

    const root2 = project()
    put(root2, 'project.yaml', 'features:\n  guard_audit: on\n')
    mkdirSync(join(root2, 'production', 'session-logs'), { recursive: true })
    symlinkSync(sentinel, join(root2, GUARD_AUDIT_RELATIVE))
    recordGuardDecision({ root: root2, realRoot: root2 }, {
      tool: 'bash', decision: 'deny', code: 'STUDIO_TEST', summary: 'blocked',
    })
    assert.equal(readFileSync(sentinel, 'utf8'), 'keep\n')
  })
})
