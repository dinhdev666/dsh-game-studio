import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import {
  analyzeCommitCommand,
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

function git(cwd: string, args: readonly string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout
}

function repo(): string {
  const root = temporary.temp('dsh-game-studio-commit-')
  put(root, '.dsh/game-studio.json', JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
  put(root, 'project.yaml', 'engine:\n  name: Web\nmodes:\n  workflow: minimal\n')
  put(root, 'assets/data/x.json', '{"ok":true}\n')
  put(root, 'src/good.ts', 'export const good = 1\n')
  git(root, ['init', '-b', 'main'])
  git(root, ['config', 'user.email', 'test@example.com'])
  git(root, ['config', 'user.name', 'Test'])
  git(root, ['add', '.'])
  git(root, ['commit', '-m', 'initial'])
  return root
}

function workspace(root: string): { root: string; realRoot: string } {
  return { root, realRoot: root }
}

function setupHook(root: string): { agent: HookAgentLike; pre: (name: string, args: unknown) => Promise<HookPreToolDecision> } {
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

describe('BUG-10 attached short-option values and escaped commit commands', () => {
  it('detects -a and pathspecs after attached short-option values', () => {
    const root = repo()
    put(root, 'assets/data/x.json', '{broken\n')
    for (const command of [
      'git commit -m"msg" -a',
      'git commit -m"msg" assets/data/x.json',
      'git commit -am"msg"',
      'git commit -Fmsg.txt -a',
    ]) {
      const analysis = analyzeCommitCommand(workspace(root), command, 'bash')
      assert.match(analysis.blocking ?? '', /BLOCKED: assets\/data\/x\.json is not valid JSON/u, command)
    }
    assert.equal(analyzeCommitCommand(workspace(root), 'git commit -m"msg" src/good.ts', 'bash').blocking, undefined)
  })

  it('analyzes escaped and quoted subcommands and validates them for every shell call', async () => {
    const root = repo()
    put(root, 'assets/data/x.json', '{broken\n')
    git(root, ['add', 'assets/data/x.json'])
    for (const command of ['git comm\\it -m x', "git 'commit' -m x", 'git "com""mit" -m x']) {
      const analysis = analyzeCommitCommand(workspace(root), command, 'bash')
      assert.match(analysis.blocking ?? '', /BLOCKED: assets\/data\/x\.json is not valid JSON/u, command)
    }
    const { pre } = setupHook(root)
    const decision = await pre('bash', { command: 'git comm\\it -m x' })
    assert.equal(decision.kind, 'deny')
    if (decision.kind === 'deny') assert.equal(decision.info?.code, 'STUDIO_INVALID_STAGED_JSON')
  })
})

describe('BUG-11 pathspec-limited commit selection', () => {
  it('does not let unrelated dirty invalid JSON block plain or path-limited commits', () => {
    const root = repo()
    put(root, 'src/good.ts', 'export const good = 2\n')
    put(root, 'assets/data/x.json', '{broken\n')
    for (const command of [
      'git commit -m "plain commit"',
      'git commit src/good.ts -m "fix: update value"',
      'git commit --only src/good.ts -m "fix: update value"',
      'git commit -m "fix: update value" -- src/good.ts',
      'git commit --include src/good.ts -m "fix: update value"',
    ]) {
      const analysis = analyzeCommitCommand(workspace(root), command, 'bash')
      assert.equal(analysis.blocking, undefined, command)
    }
  })

  it('still blocks -a, selected pathspecs, include pathspecs, and staged invalid JSON', () => {
    const root = repo()
    put(root, 'src/good.ts', 'export const good = 2\n')
    put(root, 'assets/data/x.json', '{broken\n')
    for (const command of [
      'git commit -am "all tracked"',
      'git commit -m "all tracked" -a',
      'git commit -m "selected" -- assets/data/x.json',
      'git commit assets/data/x.json -m "selected"',
      'git commit --include assets/data/x.json -m "selected"',
    ]) {
      const analysis = analyzeCommitCommand(workspace(root), command, 'bash')
      assert.match(analysis.blocking ?? '', /assets\/data\/x\.json is not valid JSON/u, command)
    }
    git(root, ['add', 'assets/data/x.json'])
    for (const command of ['git commit -m "staged bad"', 'git commit --only src/good.ts -m "only good"']) {
      const analysis = analyzeCommitCommand(workspace(root), command, 'bash')
      if (command.includes('--only')) assert.equal(analysis.blocking, undefined, command)
      else assert.match(analysis.blocking ?? '', /assets\/data\/x\.json is not valid JSON/u, command)
    }
  })

  it('resolves pathspecs from the invocation working directory inside the repository', () => {
    const root = repo()
    put(root, 'sub/feature.ts', 'export const feature = 1\n')
    git(root, ['add', 'sub/feature.ts'])
    git(root, ['commit', '-m', 'add sub feature'])
    put(root, 'sub/feature.ts', 'export const feature = 2\n')
    put(root, 'assets/data/x.json', '{broken\n')
    for (const command of [
      'cd sub && git commit feature.ts -m "update feature"',
      'git -C sub commit feature.ts -m "update feature"',
    ]) {
      assert.equal(analyzeCommitCommand(workspace(root), command, 'bash').blocking, undefined, command)
    }
  })
})

describe('IMP-06 batched commit reads', () => {
  it('validates many staged files in one commit analysis and still reports every finding', () => {
    const root = repo()
    const files: string[] = []
    for (let index = 0; index < 24; index += 1) {
      const path = `assets/data/items/item-${index}.json`
      put(root, path, index === 23 ? '{broken last\n' : `{"index":${index}}\n`)
      files.push(path)
    }
    put(root, 'src/a.ts', 'const speed = 42\n// TODO fix me\n')
    put(root, 'src/b.ts', 'const cost = 9\n// TODO fix me too\n')
    git(root, ['add', ...files, 'src/a.ts', 'src/b.ts'])
    const analysis = analyzeCommitCommand(workspace(root), 'git commit -m "batch"', 'bash')
    assert.match(analysis.blocking ?? '', /BLOCKED: assets\/data\/items\/item-23\.json is not valid JSON/u)

    put(root, 'assets/data/items/item-23.json', '{"fixed":true}\n')
    git(root, ['add', 'assets/data/items/item-23.json'])
    const warnings = analyzeCommitCommand(workspace(root), 'git commit -m "batch"', 'bash').warnings.join('\n')
    assert.match(warnings, /src\/a\.ts may contain hardcoded gameplay values/u)
    assert.match(warnings, /src\/b\.ts may contain hardcoded gameplay values/u)
    assert.match(warnings, /src\/b\.ts has TODO\/FIXME without owner tag/u)
  })

  it('skips oversized and binary staged data files with explicit advisories', () => {
    const root = repo()
    put(root, 'assets/data/huge.json', `{${' '.repeat(1024 * 1024 + 16)}`)
    writeFileSync(join(root, 'assets/data/binary.json'), Buffer.from([0, 123, 98, 97, 100]))
    git(root, ['add', 'assets/data/huge.json', 'assets/data/binary.json'])
    const analysis = analyzeCommitCommand(workspace(root), 'git commit -m "large files"', 'bash')
    assert.equal(analysis.blocking, undefined)
    const warnings = analysis.warnings.join('\n')
    assert.match(warnings, /SKIPPED: assets\/data\/huge\.json is larger than 1 MiB, so the JSON check did NOT read it/u)
    assert.match(warnings, /SKIPPED: assets\/data\/binary\.json is binary, so the JSON check did NOT read it/u)
  })

  it('validates every selected path when several staged files share one blob ID', () => {
    const root = repo()
    put(root, 'assets/data/bad.json', '{broken\n')
    put(root, 'zz-notes.txt', '{broken\n')
    git(root, ['add', 'assets/data/bad.json', 'zz-notes.txt'])
    const analysis = analyzeCommitCommand(workspace(root), 'git commit -m "same blob"', 'bash')
    assert.match(analysis.blocking ?? '', /BLOCKED: assets\/data\/bad\.json is not valid JSON/u)
  })
})

describe('commit guard hardening', () => {
  it('validates worktree content selected through --pathspec-from-file', () => {
    const root = repo()
    put(root, 'assets/data/x.json', '{broken\n')
    put(root, 'list.txt', 'assets/data/x.json\n')
    put(root, 'nul.txt', 'assets/data/x.json\0src/good.ts\0')
    for (const command of [
      'git commit --pathspec-from-file=list.txt -m "pathspec file"',
      'git commit --pathspec-from-file list.txt -m "pathspec file"',
      'git commit --pathspec-from-fil=list.txt -m "abbreviated pathspec file"',
      'git commit --pathspec-from-fil list.txt -m "abbreviated pathspec file"',
      'git commit --pathspec-from-file=nul.txt --pathspec-file-nul -m "pathspec nul"',
    ]) {
      const analysis = analyzeCommitCommand(workspace(root), command, 'bash')
      assert.match(analysis.blocking ?? '', /BLOCKED: assets\/data\/x\.json is not valid JSON/u, command)
    }
    const unreadable = analyzeCommitCommand(workspace(root), 'git commit --pathspec-from-file=missing.txt -m x', 'bash')
    assert.match(unreadable.blocking ?? '', /BLOCKED: assets\/data\/x\.json is not valid JSON/u)
  })

  it('validates staged data JSON in a repository nested inside the workspace', () => {
    const root = temporary.temp('dsh-game-studio-nested-commit-')
    put(root, '.dsh/game-studio.json', JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
    put(root, 'project.yaml', 'engine:\n  name: Web\nmodes:\n  workflow: minimal\n')
    const nested = join(root, 'sub')
    put(nested, 'assets/data/x.json', '{broken\n')
    git(nested, ['init', '-b', 'main'])
    git(nested, ['config', 'user.email', 'test@example.com'])
    git(nested, ['config', 'user.name', 'Test'])
    git(nested, ['add', '.'])
    const analysis = analyzeCommitCommand(workspace(root), 'git -C sub commit -m "nested bad"', 'bash')
    assert.match(analysis.blocking ?? '', /BLOCKED: sub\/assets\/data\/x\.json is not valid JSON/u)
  })

  it('analyzes commit commands inside shell heredocs', () => {
    const root = repo()
    put(root, 'assets/data/x.json', '{broken\n')
    git(root, ['add', 'assets/data/x.json'])
    const analysis = analyzeCommitCommand(workspace(root), "bash <<'EOF'\ngit commit -m x\nEOF", 'bash')
    assert.match(analysis.blocking ?? '', /BLOCKED: assets\/data\/x\.json is not valid JSON/u)
  })
})
