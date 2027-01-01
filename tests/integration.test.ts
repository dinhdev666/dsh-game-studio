import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import {
  apply,
  CliUsageError,
  doctorWorkspace,
  explainSetting,
  inject,
  inspectStudioMarker,
  name,
  parseCliArguments,
  resolveConfigJson,
  STUDIO_HOOK_CAPABILITIES,
  unknownConfigKeys,
  validateStudioConfig,
} from '../src/index.js'
import type { HostContext, SkillProvider } from '../src/dsh.js'
import { isReadonlyArray, useTemporaryDirectories } from './helpers.js'

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url))
const PACKAGE_VERSION = (JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { version: string }).version
const temporary = useTemporaryDirectories()

describe('built plugin bundle', () => {
  it('exports the native DSH Host plugin surface', () => {
    assert.equal(name, 'dsh-game-studio')
    assert.deepEqual(inject, ['skills'])
    assert.equal(typeof apply, 'function')
    assert.ok(STUDIO_HOOK_CAPABILITIES.some((capability) => capability.id === 'rule-advisories'))
  })

  it('exports the workspace doctor, config validation, and CLI argument APIs', () => {
    assert.equal(typeof doctorWorkspace, 'function')
    assert.equal(typeof inspectStudioMarker, 'function')
    assert.equal(typeof validateStudioConfig, 'function')
    assert.equal(typeof explainSetting, 'function')
    assert.equal(typeof resolveConfigJson, 'function')
    assert.equal(typeof unknownConfigKeys, 'function')
    assert.equal(typeof parseCliArguments, 'function')
    assert.equal(new CliUsageError('bad') instanceof Error, true)
    assert.deepEqual(unknownConfigKeys(['rigor', 'reveiw_mode']), ['reveiw_mode'])
    assert.throws(
      () => parseCliArguments(['--target', '--json'], new Set(['target']), new Set(['json'])),
      CliUsageError,
    )
  })

  it('registers all 163 packaged skills and native guardrails through apply()', async () => {
    let provider: SkillProvider | undefined
    const listeners = new Set<() => void>()
    const context = {
      skills: {
        registerProvider(create: (control: { signal: AbortSignal; invalidate: () => void }) => SkillProvider) {
          provider = create({ signal: new AbortController().signal, invalidate: () => {} })
          return () => {}
        },
      },
      on(event: string) {
        assert.ok(['tools/pre-execute', 'tools/post-execute', 'agent/created', 'agent/disposed', 'agent/turn-stopping'].includes(event), event)
        const dispose = (): void => {}
        listeners.add(dispose)
        return dispose
      },
      effect(callback: () => (() => void) | void) {
        const dispose = callback()
        return () => { dispose?.() }
      },
    } as unknown as HostContext
    apply(context)
    assert.ok(provider !== undefined)
    const listed = await provider.list({})
    assert.ok(!isReadonlyArray(listed))
    if (isReadonlyArray(listed)) return
    assert.equal(listed.complete, true)
    assert.equal(listed.candidates.length, 163)
    assert.equal(new Set(listed.candidates.map((candidate) => candidate.name)).size, 163)
    assert.ok(listed.candidates.some((candidate) => candidate.name === 'start'))
    assert.ok(listed.candidates.some((candidate) => candidate.name === 'prototype'))
    assert.ok(listed.candidates.some((candidate) => candidate.name === 'story-done'))
    assert.ok(listed.candidates.some((candidate) => candidate.name === 'router'))
    assert.ok(listed.candidates.some((candidate) => candidate.name === 'game-loop'))
    assert.ok(listed.candidates.some((candidate) => candidate.name === 'opengame-game'))
    assert.equal(listeners.size, 5)
    const start = listed.candidates.find((candidate) => candidate.name === 'start')
    assert.ok(start !== undefined)
    const loaded = await provider.get(start, {})
    assert.ok(loaded !== undefined)
    assert.match(loaded.content, /^> \*\*DSH Game Studio runtime\.\*\*/u)
    assert.match(loaded.content, /init --target \./u)
    assert.equal(await provider.get({ ...start, locator: { directory: PACKAGE_ROOT, path: join(PACKAGE_ROOT, 'SKILL.md') } }, {}), undefined)
  })
})

describe('compiled CLI and copied project runtime', () => {
  it('initializes a fresh project, resolves config through the launcher, and stays idempotent', () => {
    const target = temporary.temp('dsh-game-studio-integration-')
    const cli = join(PACKAGE_ROOT, 'dist', 'cli.js')
    const first = spawnSync(process.execPath, [cli, 'init', '--target', target, '--json'], { encoding: 'utf8' })
    assert.equal(first.status, 0, first.stderr)
    const result = JSON.parse(first.stdout) as { copied: string[]; version: string; alreadyInitialized: boolean }
    assert.equal(result.version, PACKAGE_VERSION)
    assert.equal(result.alreadyInitialized, false)
    assert.ok(result.copied.length > 500, `expected packaged studio files, got ${result.copied.length}`)
    assert.ok(existsSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md')))
    assert.ok(existsSync(join(target, '.dsh', 'agents', 'game-designer.md')))
    assert.ok(existsSync(join(target, '.dsh', 'rules', 'INDEX.md')))
    assert.ok(existsSync(join(target, '.dsh', 'docs', 'dsh-differences.md')))
    assert.ok(existsSync(join(target, '.dsh', 'runtime', 'cli.js')))
    assert.ok(existsSync(join(target, '.dsh', 'game-studio.json')))
    assert.match(readFileSync(join(target, 'project.yaml'), 'utf8'), /schema_version: 1/u)
    assert.doesNotMatch(readFileSync(join(target, '.dsh', 'scripts', 'game-studio.mjs'), 'utf8'), new RegExp(PACKAGE_ROOT.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'))

    const launcher = join(target, '.dsh', 'scripts', 'game-studio.mjs')
    const config = spawnSync(process.execPath, [launcher, 'config', 'resolve', '--root', target, '--keys', 'workflow,automation,qa.level'], { encoding: 'utf8' })
    assert.equal(config.status, 0, config.stderr)
    assert.match(config.stdout, /workflow: minimal \(rigor:minimal\)/u)
    assert.match(config.stdout, /automation: collaborative \(default\)/u)
    assert.match(config.stdout, /qa\.level: minimal \(rigor:minimal\)/u)

    const status = spawnSync(process.execPath, [cli, 'status', '--target', target, '--json'], { encoding: 'utf8' })
    assert.equal(status.status, 0, status.stderr)
    const observed = JSON.parse(status.stdout) as { initialized: boolean; stage: string; rigor: string; skillsInstalled: number }
    assert.equal(observed.initialized, true)
    assert.equal(observed.stage, 'unset')
    assert.equal(observed.rigor, 'minimal')
    assert.equal(observed.skillsInstalled, 163)

    const second = spawnSync(process.execPath, [cli, 'init', '--target', target, '--json'], { encoding: 'utf8' })
    assert.equal(second.status, 0, second.stderr)
    const repeated = JSON.parse(second.stdout) as { copied: string[]; alreadyInitialized: boolean }
    assert.equal(repeated.alreadyInitialized, true)
    assert.deepEqual(repeated.copied, [])
  })

  it('exit code 2 on usage errors', () => {
    const result = spawnSync(process.execPath, [join(PACKAGE_ROOT, 'dist', 'cli.js'), 'unknown-command'], { encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /unknown command/u)
  })

  it('runs the QA harness from the copied project runtime in workspace and package scopes', () => {
    const target = temporary.temp('dsh-game-studio-copied-qa-')
    const cli = join(PACKAGE_ROOT, 'dist', 'cli.js')
    const init = spawnSync(process.execPath, [cli, 'init', '--target', target], { encoding: 'utf8' })
    assert.equal(init.status, 0, init.stderr)
    const launcher = join(target, '.dsh', 'scripts', 'game-studio.mjs')
    const audit = spawnSync(process.execPath, [launcher, 'qa', 'audit', '--json'], { cwd: target, encoding: 'utf8' })
    assert.equal(audit.status, 0, audit.stderr)
    const report = JSON.parse(audit.stdout) as { scope?: string; counts?: Record<string, number> }
    assert.equal(report.scope, 'workspace')
    assert.equal(report.counts?.skills, 75)
    assert.equal(report.counts?.agents, 49)
    assert.equal(report.counts?.aliases, 3)

    const statik = spawnSync(process.execPath, [launcher, 'qa', 'static', 'skill-test', '--json'], { cwd: target, encoding: 'utf8' })
    assert.equal(statik.status, 0, statik.stderr)
    assert.match(statik.stdout, /"verdict":\s*"COMPLIANT"/u)

    // Package scope must also resolve the copied .dsh/qa tree when launched from outside the workspace.
    const validate = spawnSync(process.execPath, [launcher, 'qa', 'validate', '--json'], { cwd: PACKAGE_ROOT, encoding: 'utf8' })
    assert.equal(validate.status, 0, validate.stderr)
    assert.match(validate.stdout, /"valid":\s*true/u)
  })
})
