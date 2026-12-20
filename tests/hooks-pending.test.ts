import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import {
  registerStudioHooks,
  type HookAgentLike,
  type HookContentBlock,
  type HookListener,
  type HookPostToolDecision,
  type HookPreToolDecision,
  type HookToolExecutionLike,
  type HookToolResultLike,
  type HooksHost,
} from '../src/hooks/index.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function put(root: string, relativePath: string, content: string): void {
  const path = join(root, relativePath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function project(): string {
  const root = temporary.temp('dsh-game-studio-pending-')
  put(root, '.dsh/game-studio.json', JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
  return root
}

interface Harness {
  readonly agent: HookAgentLike
  pre: (exec: HookToolExecutionLike, downstream?: () => Promise<HookPreToolDecision>) => Promise<HookPreToolDecision>
  post: (exec: HookToolExecutionLike, result: HookToolResultLike, downstream?: () => Promise<HookPostToolDecision>) => Promise<HookPostToolDecision>
}

function setup(root: string): Harness {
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
  return {
    agent,
    pre: async (exec, downstream) => {
      const listener = listeners.get('tools/pre-execute')
      assert.ok(listener)
      return (listener as (exec: unknown, next: () => Promise<HookPreToolDecision>) => Promise<HookPreToolDecision>)(
        exec,
        downstream ?? (async () => ({ kind: 'allow' })),
      )
    },
    post: async (exec, result, downstream) => {
      const listener = listeners.get('tools/post-execute')
      assert.ok(listener)
      return (listener as (exec: unknown, result: unknown, next: () => Promise<HookPostToolDecision>) => Promise<HookPostToolDecision>)(
        exec,
        result,
        downstream ?? (async () => ({ kind: 'accept' })),
      )
    },
  }
}

function writeExec(agent: HookAgentLike, path: string, content: string): HookToolExecutionLike & { token: symbol } {
  return { name: 'write', arguments: { file_path: path, content }, agent, token: Symbol('write') }
}

function success(path: string): HookToolResultLike {
  return { isError: false, value: { path }, content: [{ type: 'text', text: 'written' }] }
}

function appended(decision: HookPostToolDecision): string {
  if (decision.kind !== 'accept') return ''
  return (decision.content ?? []).filter((block: HookContentBlock) => block.type === 'text').map(block => block.text ?? '').join('\n')
}

describe('BUG-21 pending hook state is always released', () => {
  it('does not replay write snapshots after an errored tool result', async () => {
    const root = project()
    put(root, 'production/epics/core/EPIC.md', '# Old epic\n')
    const harness = setup(root)
    const exec = writeExec(harness.agent, 'production/epics/core/EPIC.md', '# New epic\n')
    assert.deepEqual(await harness.pre(exec), { kind: 'allow' })
    put(root, 'production/epics/core/EPIC.md', '# New epic\n')

    const failed = await harness.post(exec, { isError: true, content: [{ type: 'text', text: 'failed' }] })
    assert.deepEqual(failed, { kind: 'accept' })
    const replay = await harness.post(exec, success(join(root, 'production/epics/core/EPIC.md')))
    assert.deepEqual(replay, { kind: 'accept' })
    assert.equal(appended(replay), '')
  })

  it('does not replay snapshots after another hook blocks post-execute or after pre-execute throws', async () => {
    const root = project()
    put(root, 'production/epics/core/EPIC.md', '# Old epic\n')
    const harness = setup(root)
    const blockedExec = writeExec(harness.agent, 'production/epics/core/EPIC.md', '# Blocked\n')
    await harness.pre(blockedExec)
    put(root, 'production/epics/core/EPIC.md', '# Blocked\n')
    const blocked = await harness.post(blockedExec, success(join(root, 'production/epics/core/EPIC.md')), async () => ({
      kind: 'block',
      feedback: [{ type: 'text', text: 'blocked elsewhere' }],
    }))
    assert.equal(blocked.kind, 'block')
    const afterBlock = await harness.post(blockedExec, success(join(root, 'production/epics/core/EPIC.md')))
    assert.deepEqual(afterBlock, { kind: 'accept' })

    const thrownExec = writeExec(harness.agent, 'production/epics/core/EPIC.md', '# Thrown\n')
    await assert.rejects(harness.pre(thrownExec, async () => { throw new Error('downstream failed') }), /downstream failed/u)
    put(root, 'production/epics/core/EPIC.md', '# Thrown\n')
    const afterThrow = await harness.post(thrownExec, success(join(root, 'production/epics/core/EPIC.md')))
    assert.deepEqual(afterThrow, { kind: 'accept' })
  })
})