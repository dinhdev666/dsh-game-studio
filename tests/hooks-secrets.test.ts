import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { registerStudioHooks, type HookAgentLike, type HookListener, type HookPreToolDecision, type HooksHost } from '../src/hooks/index.js'
import { relativeToWorkspace } from '../src/hooks/workspace.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function put(root: string, relativePath: string, content: string): string {
  const path = join(root, relativePath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
  return path
}

function project(): string {
  const root = temporary.temp('dsh-game-studio-secrets-')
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

describe('BUG-05 secret file read guard', () => {
  it('denies case variants, symlink aliases, editor views, and grep targets', async () => {
    const root = project()
    put(root, '.env', 'TOKEN=super-secret\n')
    put(root, 'README.md', '# Notes\n')
    symlinkSync(join(root, '.env'), join(root, 'notes.txt'))
    const { pre } = setup(root)
    const attempts: Array<readonly [string, Record<string, unknown>]> = [
      ['read', { file_path: '.env' }],
      ['read', { file_path: '.ENV' }],
      ['read', { file_path: 'notes.txt' }],
      ['read', { file_path: join(root, 'notes.txt') }],
      ['str_replace_editor', { command: 'view', path: '.env' }],
      ['str_replace_editor', { command: 'view', path: '.ENV' }],
      ['grep', { pattern: 'TOKEN', path: '.env' }],
      ['grep', { pattern: 'TOKEN', path: 'notes.txt' }],
    ]
    for (const [tool, args] of attempts) {
      const decision = await pre(tool, args)
      assert.equal(decision.kind, 'deny', `${tool} ${JSON.stringify(args)}`)
      if (decision.kind === 'deny') assert.equal(decision.info?.code, 'STUDIO_SECRET_FILE')
    }
  })

  it('allows documented example templates and ordinary files', async () => {
    const root = project()
    put(root, '.env.example', 'TOKEN=replace-me\n')
    put(root, '.env.sample', 'TOKEN=replace-me\n')
    put(root, 'README.md', '# Notes\n')
    const { pre } = setup(root)
    const allowed: Array<readonly [string, Record<string, unknown>]> = [
      ['read', { file_path: '.env.example' }],
      ['read', { file_path: '.env.sample' }],
      ['read', { file_path: 'README.md' }],
      ['str_replace_editor', { command: 'view', path: '.env.example' }],
      ['grep', { pattern: 'TOKEN', path: '.env.example' }],
      ['grep', { pattern: 'Notes', path: 'README.md' }],
      ['write', { file_path: '.env.example', content: 'TOKEN=replace-me\n' }],
      ['edit', { file_path: '.env.sample', old_string: 'replace-me', new_string: 'value' }],
    ]
    for (const [tool, args] of allowed) {
      const decision = await pre(tool, args)
      assert.deepEqual(decision, { kind: 'allow' }, `${tool} ${JSON.stringify(args)}`)
    }
  })

  it('denies mutations through symlink aliases and case variants', async () => {
    const root = project()
    put(root, '.env', 'TOKEN=super-secret\n')
    symlinkSync(join(root, '.env'), join(root, 'notes.txt'))
    const { pre } = setup(root)
    for (const [tool, args] of [
      ['write', { file_path: 'notes.txt', content: 'x' }],
      ['edit', { file_path: '.ENV', old_string: 'a', new_string: 'b' }],
    ] as const) {
      const decision = await pre(tool, args)
      assert.equal(decision.kind, 'deny', `${tool} ${JSON.stringify(args)}`)
      if (decision.kind === 'deny') assert.equal(decision.info?.code, 'STUDIO_SECRET_FILE')
    }
  })
})

describe('IMP-09 canonical containment', () => {
  it('keeps in-root names beginning with two dots inside the workspace', () => {
    const root = project()
    const path = put(root, '..notes.md', 'notes\n')
    assert.equal(relativeToWorkspace({ root, realRoot: root }, path), '..notes.md')
    const nested = put(root, 'src/..hidden/file.ts', 'x\n')
    assert.equal(relativeToWorkspace({ root, realRoot: root }, nested), 'src/..hidden/file.ts')
  })

  it('resolves symlink escapes and missing children under symlinked directories as outside', () => {
    const root = project()
    const outside = temporary.temp('dsh-game-studio-outside-')
    put(outside, 'secret.txt', 'outside\n')
    symlinkSync(outside, join(root, 'escape'))
    const workspace = { root, realRoot: root }
    assert.equal(relativeToWorkspace(workspace, join(root, 'escape', 'secret.txt')), undefined)
    assert.equal(relativeToWorkspace(workspace, join(root, 'escape', 'not-created-yet.txt')), undefined)
    assert.equal(relativeToWorkspace(workspace, join(root, 'escape', 'new-file.txt')), undefined)
  })

  it('still denies protected runtime writes through symlinks that resolve into the runtime tree', async () => {
    const root = project()
    put(root, '.dsh/runtime/cli.js', 'console.log(1)\n')
    symlinkSync(join(root, '.dsh/runtime/cli.js'), join(root, 'runtime-alias.js'))
    const { pre } = setup(root)
    const denied = await pre('write', { file_path: 'runtime-alias.js', content: 'x' })
    assert.equal(denied.kind, 'deny')
    if (denied.kind === 'deny') assert.equal(denied.info?.code, 'STUDIO_PROTECTED_RUNTIME')
  })
})
