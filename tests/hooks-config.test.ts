import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import {
  buildOrientation,
  cachedStudioConfig,
  matchStudioRules,
  readGuardSettings,
  registerStudioHooks,
  updatesEnabled,
  type HookAgentLike,
  type HookListener,
  type HooksHost,
} from '../src/hooks/index.js'
import { resolveSetting } from '../src/config/studio-config.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function put(root: string, relativePath: string, content: string): string {
  const path = join(root, relativePath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
  return path
}

function project(): string {
  const root = temporary.temp('dsh-game-studio-config-')
  put(root, '.dsh/game-studio.json', JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
  return root
}

function host(): { listeners: Map<string, HookListener>; host: HooksHost } {
  const listeners = new Map<string, HookListener>()
  return {
    listeners,
    host: {
      on(event, listener) {
        listeners.set(event, listener)
        return () => { listeners.delete(event) }
      },
      logger: { warn: () => {} },
      workingDirectory: { get: session => (session as { header?: { cwd?: string } }).header?.cwd },
    },
  }
}

function agent(root: string): HookAgentLike {
  return { id: 'session-1', session: { id: 'session-1', header: { cwd: root } } }
}

describe('BUG-09 orphan local configuration', () => {
  it('ignores read-guard and update preferences without a project.yaml base', () => {
    const root = project()
    put(root, 'project.local.yaml', 'features:\n  read_guard: "off"\nupdates:\n  check: false\n')
    assert.equal(readGuardSettings(root).enabled, true)
    assert.equal(updatesEnabled(root, {}), true)
  })

  it('keeps valid local overrides effective when the base exists', () => {
    const root = project()
    put(root, 'project.yaml', 'features:\n  read_guard: on\nupdates:\n  check: true\n')
    put(root, 'project.local.yaml', 'features:\n  read_guard: "off"\nupdates:\n  check: false\n')
    assert.equal(readGuardSettings(root).enabled, false)
    assert.equal(updatesEnabled(root, {}), false)
  })

  it('ignores orphan session-state switches in orientation and turn-end archiving', () => {
    const root = project()
    put(root, 'project.local.yaml', 'features:\n  session_state: off\n')
    put(root, 'design/gdd/game-concept.md', '# Concept\n')
    put(root, 'production/session-state/active.md', '# State\n<!-- CHECKPOINT -->\nTask: Keep me\n<!-- /CHECKPOINT -->\n')
    const orientation = buildOrientation({ root, realRoot: root }, { git: false }).join('\n')
    assert.match(orientation, /Active session state detected/u)
    assert.match(orientation, /Task: Keep me/u)

    const registered = host()
    registerStudioHooks(registered.host, { now: () => new Date(2026, 11, 20, 11, 2, 3) })
    registered.listeners.get('agent/turn-stopping')?.({ agent: agent(root), turn: 1 })
    assert.equal(existsSync(join(root, 'production/session-logs/session-log.md')), true)
    assert.match(readFileSync(join(root, 'production/session-logs/session-log.md'), 'utf8'), /Task: Keep me/u)
  })
})

describe('FEAT-05 workspace schema compatibility', () => {
  it('does not activate hook guardrails for future or malformed markers', async () => {
    for (const marker of [
      JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 99, version: '9.9.9' }),
      JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 'one', version: '1.0.0' }),
    ]) {
      const root = temporary.temp('dsh-game-studio-hook-schema-')
      put(root, '.dsh/game-studio.json', marker)
      const registered = host()
      registerStudioHooks(registered.host)
      const listener = registered.listeners.get('tools/pre-execute')
      assert.ok(listener)
      const decision = await (listener as (exec: unknown, next: () => Promise<{ kind: 'allow' }>) => Promise<{ kind: string }>)(
        { name: 'bash', arguments: { command: 'git push --force origin main' }, agent: agent(root), token: Symbol('schema') },
        async () => ({ kind: 'allow' }),
      )
      assert.equal(decision.kind, 'allow')
    }
  })
})

describe('IMP-05 config and rule caches', () => {
  it('reuses a parsed config snapshot and invalidates it when files change', () => {
    const root = project()
    put(root, 'project.yaml', 'modes:\n  workflow: minimal\n')
    const first = cachedStudioConfig(root)
    assert.equal(cachedStudioConfig(root), first)
    assert.equal(Object.isFrozen(first), true)
    assert.equal(Object.isFrozen(first.base.data), true)
    assert.equal(resolveSetting(first, 'modes.workflow').value, 'minimal')

    put(root, 'project.yaml', 'modes:\n  workflow: full\n')
    const second = cachedStudioConfig(root)
    assert.notEqual(second, first)
    assert.equal(resolveSetting(second, 'modes.workflow').value, 'full')
  })

  it('recompiles rules when a rule file changes', () => {
    const root = project()
    put(root, '.dsh/rules/all.md', '---\npaths:\n  - "**/*.ts"\n---\nFirst body.\n')
    const workspace = { root, realRoot: root }
    assert.equal(matchStudioRules(workspace, ['src/a.ts'])[0]?.rule.body, 'First body.')

    put(root, '.dsh/rules/all.md', '---\npaths:\n  - "**/*.ts"\n---\nSecond body.\n')
    assert.equal(matchStudioRules(workspace, ['src/a.ts'])[0]?.rule.body, 'Second body.')
  })
})
