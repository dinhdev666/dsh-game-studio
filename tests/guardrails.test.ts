import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import {
  analyzeCommitCommand,
  appendCompactionLog,
  archiveSessionState,
  buildOrientation,
  checkReadGuard,
  isNewerVersion,
  readUpdateCache,
  refreshUpdateCache,
  registerStudioHooks,
  resetUpdateRefreshState,
  snapshotMutationTargets,
  updateNotice,
  writeGuardAdvisories,
  type HookAgentLike,
  type HookContentBlock,
  type HookListener,
  type HookPostToolDecision,
  type HookPreToolDecision,
  type HookToolExecutionLike,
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
  const root = temporary.temp('dsh-game-studio-guardrails-')
  put(root, '.dsh/game-studio.json', JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
  return root
}

function agent(root: string, id = 'session-1', extraHeader: Record<string, unknown> = {}): HookAgentLike {
  return { id, session: { id, header: { cwd: root, ...extraHeader } } }
}

function execFor(agentValue: HookAgentLike, name: string, args: unknown): HookToolExecutionLike & { token: symbol } {
  return { name, arguments: args, agent: agentValue, signal: new AbortController().signal, token: Symbol(name) }
}

interface Registered {
  readonly host: HooksHost
  readonly listeners: Map<string, HookListener>
}

function host(): Registered {
  const listeners = new Map<string, HookListener>()
  const value: HooksHost = {
    on(event, listener) {
      listeners.set(event, listener)
      return () => { listeners.delete(event) }
    },
    logger: { warn: () => {} },
    workingDirectory: { get: session => (session as { header?: { cwd?: string } }).header?.cwd },
  }
  return { host: value, listeners }
}

async function pre(registered: Registered, exec: HookToolExecutionLike): Promise<HookPreToolDecision> {
  const listener = registered.listeners.get('tools/pre-execute')
  assert.ok(listener)
  return (listener as (exec: unknown, next: () => Promise<HookPreToolDecision>) => Promise<HookPreToolDecision>)(exec, async () => ({ kind: 'allow' }))
}

async function post(registered: Registered, exec: HookToolExecutionLike, result: { isError: false; value: unknown; content: HookContentBlock[] }): Promise<HookPostToolDecision> {
  const listener = registered.listeners.get('tools/post-execute')
  assert.ok(listener)
  return (listener as (exec: unknown, result: unknown, next: () => Promise<HookPostToolDecision>) => Promise<HookPostToolDecision>)(exec, result, async () => ({ kind: 'accept' }))
}

function appended(decision: HookPostToolDecision): string {
  assert.equal(decision.kind, 'accept')
  if (decision.kind !== 'accept') return ''
  return (decision.content ?? []).filter((block) => block.type === 'text').map((block) => block.text ?? '').join('\n')
}

function git(cwd: string, args: readonly string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)
}

describe('native read guard and sensitive paths', () => {
  it('refuses unbounded large design reads with headings and allows ranged or disabled reads', async () => {
    const root = project()
    const headings = ['# Big Design', '## Overview', '```md', '## Not A Heading', '```', '## Rules', '## Acceptance Criteria']
    const body = `${headings.join('\n')}\n${'x'.repeat(45 * 1024)}\n`
    const big = put(root, 'design/gdd/big.md', body)
    const small = put(root, 'design/gdd/small.md', '# Small\nshort\n')
    const registered = host()
    registerStudioHooks(registered.host)
    const current = agent(root)

    const unbounded = execFor(current, 'read', { file_path: big })
    const denied = await pre(registered, unbounded)
    assert.equal(denied.kind, 'deny')
    if (denied.kind === 'deny') {
      assert.equal(denied.info?.code, 'STUDIO_READ_GUARD')
      assert.match(denied.reason, /4[56] KB.*40 KB/u)
      assert.match(denied.reason, /Big Design/)
      assert.match(denied.reason, /Rules/)
      assert.doesNotMatch(denied.reason, /Not A Heading/)
    }
    assert.deepEqual(await pre(registered, execFor(current, 'read', { file_path: big, offset: 1, limit: 20 })), { kind: 'allow' })
    assert.deepEqual(await pre(registered, execFor(current, 'read', { file_path: big, limit: 5 })), { kind: 'allow' })
    assert.deepEqual(await pre(registered, execFor(current, 'read', { file_path: small })), { kind: 'allow' })
    assert.match(checkReadGuard({ root, realRoot: root }, { file_path: big })?.reason ?? '', /Read refused/u)
  })

  it('honors local threshold and project off switch', async () => {
    const root = project()
    const doc = put(root, 'docs/architecture/adr-0001-big.md', `# ADR\n${'a'.repeat(3000)}\n`)
    put(root, 'project.yaml', 'features:\n  read_guard: on\n  read_guard_kb: 2\n')
    const registered = host()
    registerStudioHooks(registered.host)
    const localDenied = await pre(registered, execFor(agent(root), 'read', { file_path: doc }))
    assert.equal(localDenied.kind, 'deny')
    put(root, 'project.local.yaml', 'features:\n  read_guard: "off"\n')
    assert.deepEqual(await pre(registered, execFor(agent(root), 'read', { file_path: doc })), { kind: 'allow' })
  })

  it('denies secret reads and binary engine asset mutations', async () => {
    const root = project()
    put(root, '.env', 'TOKEN=secret\n')
    put(root, 'Content/Art/Hero.uasset', 'binary')
    const registered = host()
    registerStudioHooks(registered.host)
    const current = agent(root)
    const secret = await pre(registered, execFor(current, 'read', { file_path: '.env' }))
    assert.equal(secret.kind, 'deny')
    assert.equal(secret.kind === 'deny' ? secret.info?.code : '', 'STUDIO_SECRET_FILE')
    const writeSecret = await pre(registered, execFor(current, 'write', { file_path: '.env.local', content: 'x' }))
    assert.equal(writeSecret.kind, 'deny')
    const asset = await pre(registered, execFor(current, 'edit', { file_path: 'Content/Art/Hero.uasset', old_string: 'a', new_string: 'b' }))
    assert.equal(asset.kind, 'deny')
    assert.equal(asset.kind === 'deny' ? asset.info?.code : '', 'STUDIO_BINARY_ASSET')
  })
})

describe('hook hardening and bookkeeping', () => {
  it('refuses to append or archive session logs through symlinked directories', () => {
    const root = project()
    const outside = temporary.temp('dsh-game-studio-outside-logs-')
    symlinkSync(outside, join(root, 'production'), 'dir')
    const workspace = { root, realRoot: root }
    assert.throws(() => appendCompactionLog(workspace, new Date(2026, 11, 20, 11, 2, 3)), /symlink/u)
    put(root, 'production/session-state/active.md', 'Task: Hidden\n')
    archiveSessionState(workspace, new Date(2026, 11, 20, 11, 2, 3))
    assert.equal(existsSync(join(outside, 'session-logs', 'compaction-log.txt')), false)
    assert.equal(existsSync(join(outside, 'session-logs', 'session-log.md')), false)
  })

  it('does not report a project as fresh when a non-source file sorts first', () => {
    const root = project()
    put(root, 'src/README.md', '# notes\n')
    put(root, 'src/main.ts', 'export const value = 1\n')
    const lines = buildOrientation({ root, realRoot: root }, { git: false }).join('\n')
    assert.doesNotMatch(lines, /fresh project/u)
  })

  it('warns when a flat project prototype reaches root source files', () => {
    const root = project()
    put(root, 'project.yaml', 'engine:\n  name: Web\n  code_root: "."\n')
    put(root, 'src/main.ts', 'export const value = 1\n')
    put(root, 'prototypes/demo/game.js', '// PROTOTYPE - NOT FOR PRODUCTION\nimport "../../src/main.ts"\n')
    const absolute = join(root, 'prototypes/demo/game.js')
    const warnings = writeGuardAdvisories({ root, realRoot: root }, { name: 'write', arguments: {} }, [
      { absolute, relative: 'prototypes/demo/game.js', existed: false },
    ]).join('\n')
    assert.match(warnings, /reaches from prototypes\/ into the code root/u)
  })

  it('keeps write snapshots metadata-only for large non-config assets', () => {
    const root = project()
    put(root, 'project.yaml', 'modes:\n  rigor: standard\n')
    put(root, 'assets/big.bin', 'binary-ish content\n')
    const snapshots = snapshotMutationTargets({ root, realRoot: root }, {
      name: 'write',
      arguments: { file_path: join(root, 'assets/big.bin'), content: 'new' },
    })
    assert.equal(snapshots.length, 1)
    assert.equal(snapshots[0]?.content, undefined)
    const configSnapshots = snapshotMutationTargets({ root, realRoot: root }, {
      name: 'write',
      arguments: { file_path: join(root, 'project.yaml'), content: 'modes:\n  rigor: full\n' },
    })
    assert.match(configSnapshots[0]?.content ?? '', /rigor: standard/u)
  })
})

describe('native write, registry, asset and skill advisories', () => {
  it('warns about protected overwrites, invalid config, prototype boundaries, freeze and subagent writes', async () => {
    const root = project()
    put(root, 'project.yaml', 'modes:\n  automation: collaborative\n')
    put(root, 'production/epics/core/EPIC.md', '# Old epic\n')
    put(root, 'production/localization/freeze-status.md', '**Status**: ACTIVE\n**Called**: 2026-12-01\n')
    put(root, 'prototypes/demo/game.js', 'console.log("hi")\n')
    const registered = host()
    registerStudioHooks(registered.host)
    const current = agent(root)

    const epic = execFor(current, 'write', { file_path: 'production/epics/core/EPIC.md', content: '# New\n' })
    assert.deepEqual(await pre(registered, epic), { kind: 'allow' })
    put(root, 'production/epics/core/EPIC.md', '# New\n')
    const epicAdvisory = appended(await post(registered, epic, { isError: false, value: { path: join(root, 'production/epics/core/EPIC.md') }, content: [{ type: 'text', text: 'ok' }] }))
    assert.match(epicAdvisory, /never overwritten/u)
    assert.match(epicAdvisory, /\/create-epics/u)

    const configExec = execFor(current, 'write', { file_path: 'project.yaml', content: 'modes:\n  automation: automatic\n' })
    await pre(registered, configExec)
    put(root, 'project.yaml', 'modes:\n  automation: automatic\n')
    const configAdvisory = appended(await post(registered, configExec, { isError: false, value: { path: join(root, 'project.yaml') }, content: [] }))
    assert.match(configAdvisory, /automation is automatic/u)
    assert.match(configAdvisory, /collaborative\|guided\|autonomous/u)

    const protoExec = execFor(current, 'write', { file_path: 'prototypes/demo/game.js', content: 'console.log("changed")\n' })
    await pre(registered, protoExec)
    put(root, 'prototypes/demo/game.js', 'import("../src/game.ts")\n')
    const protoAdvisory = appended(await post(registered, protoExec, { isError: false, value: { path: join(root, 'prototypes/demo/game.js') }, content: [] }))
    assert.match(protoAdvisory, /PROTOTYPE - NOT FOR PRODUCTION/u)
    assert.match(protoAdvisory, /reaches from prototypes\/ into the code root/u)

    const freezeExec = execFor(current, 'write', { file_path: 'assets/data/strings/en.json', content: '{"hello":"Hi"}\n' })
    await pre(registered, freezeExec)
    put(root, 'assets/data/strings/en.json', '{"hello":"Hi"}\n')
    const freezeAdvisory = appended(await post(registered, freezeExec, { isError: false, value: { path: join(root, 'assets/data/strings/en.json') }, content: [] }))
    assert.match(freezeAdvisory, /string freeze is ACTIVE/u)
    assert.match(freezeAdvisory, /2026-12-01/u)

    const delegated = agent(root, 'child-1', { origin: 'subagent' })
    const childExec = execFor(delegated, 'write', { file_path: 'src/player.ts', content: 'export {}\n' })
    await pre(registered, childExec)
    put(root, 'src/player.ts', 'export {}\n')
    const childAdvisory = appended(await post(registered, childExec, { isError: false, value: { path: join(root, 'src/player.ts') }, content: [] }))
    assert.match(childAdvisory, /subagent writes src\/player.ts/u)
  })

  it('warns on registry removals and invalid statuses, validates assets, and reminds about skill tests', async () => {
    const root = project()
    const entityText = [
      'version: 1',
      'entities:',
      '  - name: goblin',
      '    status: active',
      '  - name: troll',
      '    status: deprecated',
      '',
    ].join('\n')
    put(root, 'design/registry/entities.yaml', entityText)
    put(root, 'assets/data/units.json', '{"ok":true}\n')
    put(root, 'assets/My File.png', 'not really png')
    put(root, '.dsh/skills/start/SKILL.md', '# old\n')
    const registered = host()
    registerStudioHooks(registered.host)
    const current = agent(root)

    const registryExec = execFor(current, 'write', { file_path: 'design/registry/entities.yaml', content: entityText.replace('  - name: troll\n    status: deprecated\n', '') })
    await pre(registered, registryExec)
    put(root, 'design/registry/entities.yaml', 'version: 1\nentities:\n  - name: goblin\n    status: inactive\n')
    const registryAdvisory = appended(await post(registered, registryExec, { isError: false, value: { path: join(root, 'design/registry/entities.yaml') }, content: [] }))
    assert.match(registryAdvisory, /Registry check on design\/registry\/entities\.yaml/u)
    assert.match(registryAdvisory, /removes 1 entry.*troll/u)
    assert.match(registryAdvisory, /goblin set to inactive/u)

    const assetExec = execFor(current, 'write', { file_path: 'assets/data/units.json', content: '{bad json' })
    await pre(registered, assetExec)
    put(root, 'assets/data/units.json', '{bad json')
    const assetAdvisory = appended(await post(registered, assetExec, { isError: false, value: { path: join(root, 'assets/data/units.json') }, content: [] }))
    assert.match(assetAdvisory, /Asset Validation: ERRORS/u)
    assert.match(assetAdvisory, /not valid JSON/u)

    const pngExec = execFor(current, 'write', { file_path: 'assets/My File.png', content: 'x' })
    await pre(registered, pngExec)
    put(root, 'assets/My File.png', 'x')
    const pngAdvisory = appended(await post(registered, pngExec, { isError: false, value: { path: join(root, 'assets/My File.png') }, content: [] }))
    assert.match(pngAdvisory, /lowercase with underscores/u)

    const skillExec = execFor(current, 'write', { file_path: '.dsh/skills/start/SKILL.md', content: '# new\n' })
    await pre(registered, skillExec)
    put(root, '.dsh/skills/start/SKILL.md', '# new\n')
    const skillAdvisory = appended(await post(registered, skillExec, { isError: false, value: { path: join(root, '.dsh/skills/start/SKILL.md') }, content: [] }))
    assert.match(skillAdvisory, /Skill modified: start\. Run \/skill-test static start/u)
  })
})

describe('expanded shell safety and release advisories', () => {
  it('denies destructive and privileged commands while allowing scoped equivalents', async () => {
    const root = project()
    const registered = host()
    registerStudioHooks(registered.host)
    const current = agent(root)
    for (const command of ['rm -rf build', 'rm -r -f build', 'sudo ls', 'chmod 777 script.sh', 'git reset --hard HEAD', 'git clean -fdx', 'git push --force origin feature']) {
      const decision = await pre(registered, execFor(current, 'bash', { command }))
      assert.equal(decision.kind, 'deny', command)
    }
    const ps = await pre(registered, execFor(current, 'pwsh', { command: 'Remove-Item -Recurse -Force build' }))
    assert.equal(ps.kind, 'deny')
    for (const command of ['rm build/file.txt', 'chmod 755 script.sh', 'git reset --soft HEAD~1', 'git clean -n', 'git push origin feature']) {
      const decision = await pre(registered, execFor(current, 'bash', { command }))
      assert.deepEqual(decision, { kind: 'allow' }, command)
    }
  })

  it('appends protected-branch and release-action reminders after shell calls', async () => {
    const root = project()
    const registered = host()
    registerStudioHooks(registered.host)
    const current = agent(root)
    const pushExec = execFor(current, 'bash', { command: 'git push origin release/1.0' })
    assert.deepEqual(await pre(registered, pushExec), { kind: 'allow' })
    const pushAdvisory = appended(await post(registered, pushExec, { isError: false, value: { exitCode: 0 }, content: [{ type: 'text', text: 'done' }] }))
    assert.match(pushAdvisory, /Push to protected branch 'release\/1\.0'/u)
    assert.match(pushAdvisory, /Ensure build passes/u)

    const releaseExec = execFor(current, 'bash', { command: 'git tag v1.0.0 && gh release create v1.0.0 && butler push dist game/itch' })
    const releaseAdvisory = appended(await post(registered, releaseExec, { isError: false, value: {}, content: [] }))
    assert.match(releaseAdvisory, /runs git tag, gh release, butler push/u)
    assert.match(releaseAdvisory, /ask first/u)
  })
})

describe('native commit validation', () => {
  it('blocks invalid staged data JSON and warns about design, code values and TODO owners', async () => {
    const root = project()
    git(root, ['init', '-b', 'main'])
    git(root, ['config', 'user.email', 'test@example.com'])
    git(root, ['config', 'user.name', 'Test'])
    put(root, 'project.yaml', 'engine:\n  name: Web\nmodes:\n  workflow: standard\n')
    put(root, 'assets/data/bad.json', '{not json')
    git(root, ['add', '.'])
    const blocked = analyzeCommitCommand({ root, realRoot: root }, 'git commit -m "test"', 'bash')
    assert.match(blocked.blocking ?? '', /BLOCKED: assets\/data\/bad\.json is not valid JSON/u)

    put(root, 'assets/data/bad.json', '{"valid":true}\n')
    put(root, 'design/gdd/combat.md', '# Combat\nOverview only\n')
    put(root, 'src/player.ts', 'const speed = 42\n// TODO fix this later\n')
    git(root, ['add', '.'])
    const registered = host()
    registerStudioHooks(registered.host)
    const commit = execFor(agent(root), 'bash', { command: 'git commit -m "test"' })
    assert.deepEqual(await pre(registered, commit), { kind: 'allow' })
    const advisory = appended(await post(registered, commit, { isError: false, value: { exitCode: 0 }, content: [] }))
    assert.match(advisory, /Commit Validation Warnings/u)
    assert.match(advisory, /combat\.md missing section required at workflow=standard: Detailed/u)
    assert.match(advisory, /src\/player\.ts may contain hardcoded gameplay values/u)
    assert.match(advisory, /src\/player\.ts has TODO\/FIXME without owner tag/u)

    put(root, 'assets/data/bad.json', '{broken again')
    git(root, ['add', 'assets/data/bad.json'])
    const denied = await pre(registered, execFor(agent(root), 'bash', { command: 'git commit -m "bad data"' }))
    assert.equal(denied.kind, 'deny')
    if (denied.kind === 'deny') assert.equal(denied.info?.code, 'STUDIO_INVALID_STAGED_JSON')
  })
})

describe('session orientation and update notice', () => {
  it('reports review mode, config and stage disagreement, checkpoint preview, and fresh projects', () => {
    const fresh = project()
    const freshLines = buildOrientation({ root: fresh, realRoot: fresh }, { git: false }).join('\n')
    assert.match(freshLines, /Review mode: solo/u)
    assert.match(freshLines, /fresh project.*\/start/u)

    const root = project()
    put(root, '.git/HEAD', 'ref: refs/heads/main\n')
    put(root, 'project.yaml', 'engine:\n  name: Web\nmodes:\n  rigor: standard\n  automation: automatic\nproject:\n  stage: Concept\n')
    put(root, 'production/stage.txt', 'Production\n')
    put(root, 'production/session-state/active.md', [
      '# Session',
      '<!-- CHECKPOINT -->',
      '**Branch:** `feature/ui`',
      'Task: Finish HUD',
      '<!-- /CHECKPOINT -->',
      'narrative',
    ].join('\n'))
    const text = buildOrientation({ root, realRoot: root }, { git: false }).join('\n')
    assert.match(text, /Git branch: main/u)
    assert.match(text, /Review mode: lean/u)
    assert.match(text, /modes\.automation.*not a valid value/u)
    assert.match(text, /Stage sources disagree/u)
    assert.match(text, /from branch feature\/ui; you are on main/u)
    assert.match(text, /Task: Finish HUD/u)
  })

  it('compares versions and reads or refreshes the cached update notice', async () => {
    assert.equal(isNewerVersion('1.4.0', '1.3.0'), true)
    assert.equal(isNewerVersion('v1.3.1', '1.3.0'), true)
    assert.equal(isNewerVersion('1.3.0', '1.3.0'), false)
    assert.equal(isNewerVersion('1.2.9', '1.3.0'), false)
    assert.equal(isNewerVersion('1.3.0-dev', '1.3.0'), false)
    const root = project()
    const cacheDir = temporary.temp('dsh-game-studio-update-cache-')
    const now = () => 1_800_000_000
    const baseOptions = { currentVersion: '1.3.0', cacheDir, now, allowNetwork: false, env: {} }
    assert.equal(updateNotice(root, baseOptions), '')
    const fetchImpl = (async () => new Response(JSON.stringify({ tag_name: 'v1.4.0' }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    const refreshed = await refreshUpdateCache({ ...baseOptions, fetchImpl })
    assert.equal(refreshed.latest, '1.4.0')
    assert.equal(readUpdateCache(baseOptions).latest, '1.4.0')
    const notice = updateNotice(root, baseOptions)
    assert.match(notice, /DSH Game Studio 1\.4\.0 is out/u)
    assert.match(notice, /updates\.check=false/u)
    assert.equal(updateNotice(root, { ...baseOptions, env: { CI: 'true' } }), '')
    put(root, 'project.yaml', 'updates:\n  check: false\n')
    assert.equal(updateNotice(root, baseOptions), '')
    const freshRoot = project()
    const refreshCache = temporary.temp('dsh-game-studio-update-refresh-')
    resetUpdateRefreshState()
    const refreshOptions = { currentVersion: '1.3.0', cacheDir: refreshCache, now, fetchImpl, allowNetwork: true, env: {} }
    assert.equal(updateNotice(freshRoot, refreshOptions), '')
    let refreshedNotice = readUpdateCache(refreshOptions)
    const deadline = Date.now() + 2000
    while (refreshedNotice.latest !== '1.4.0' && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
      refreshedNotice = readUpdateCache(refreshOptions)
    }
    assert.equal(refreshedNotice.latest, '1.4.0')
    assert.match(updateNotice(freshRoot, { ...refreshOptions, allowNetwork: false }), /DSH Game Studio 1\.4\.0 is out/u)
    resetUpdateRefreshState()
  })
})

describe('native session checkpoint archive', () => {
  it('logs compaction and archives only changed root checkpoint state', () => {
    const root = project()
    put(root, 'production/session-state/active.md', '# State\n<!-- CHECKPOINT -->\nTask: First\n<!-- /CHECKPOINT -->\n')
    const registered = host()
    registerStudioHooks(registered.host, { now: () => new Date(2026, 11, 20, 11, 2, 3) })
    const current = agent(root)
    const created = registered.listeners.get('agent/created')
    const stopping = registered.listeners.get('agent/turn-stopping')
    assert.ok(created)
    assert.ok(stopping)
    created({ agent: current, source: 'compact' })
    const compaction = join(root, 'production/session-logs/compaction-log.txt')
    assert.equal(existsSync(compaction), true)
    assert.match(readFileSync(compaction, 'utf8'), /Context compaction occurred at 2026-12-20T/u)

    stopping({ agent: current, turn: 1 })
    const log = join(root, 'production/session-logs/session-log.md')
    const first = readFileSync(log, 'utf8')
    assert.match(first, /## Archived Session State: 20261220_110203/u)
    assert.match(first, /Task: First/u)
    assert.equal(existsSync(join(root, 'production/session-state/active.md')), true)
    stopping({ agent: current, turn: 2 })
    assert.equal(readFileSync(log, 'utf8'), first)

    put(root, 'production/session-state/active.md', '# State\n<!-- CHECKPOINT -->\nTask: Second\n<!-- /CHECKPOINT -->\n')
    stopping({ agent: current, turn: 3 })
    assert.match(readFileSync(log, 'utf8'), /Task: Second/u)

    const beforeChild = readFileSync(log, 'utf8')
    stopping({ agent: agent(root, 'child', { origin: 'subagent' }), turn: 1 })
    assert.equal(readFileSync(log, 'utf8'), beforeChild)

    const disabled = project()
    put(disabled, 'project.yaml', 'features:\n  session_state: off\n')
    put(disabled, 'production/session-state/active.md', 'Task: Hidden\n')
    const offHost = host()
    registerStudioHooks(offHost.host, { now: () => new Date(2026, 11, 20, 11, 2, 3) })
    const offAgent = agent(disabled)
    offHost.listeners.get('agent/created')?.({ agent: offAgent, source: 'compact' })
    offHost.listeners.get('agent/turn-stopping')?.({ agent: offAgent, turn: 1 })
    assert.equal(existsSync(join(disabled, 'production/session-logs/session-log.md')), false)
    assert.equal(existsSync(join(disabled, 'production/session-logs/compaction-log.txt')), false)
  })
})
