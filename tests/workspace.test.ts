import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { initializeWorkspace, isInitializedStudio, readStudioMarker, studioStatus, STUDIO_LAUNCHER, STUDIO_MARKER } from '../src/workspace/init.js'

const temporary: string[] = []
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temporary.push(dir)
  return dir
}

function fixturePackage(): string {
  const root = temp('dsh-game-studio-pkg-')
  mkdirSync(join(root, 'studio', 'skills', 'start'), { recursive: true })
  mkdirSync(join(root, 'studio', 'scripts'), { recursive: true })
  mkdirSync(join(root, 'dist', 'workspace'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dsh-game-studio', version: '1.2.3' }))
  writeFileSync(join(root, 'studio', 'skills', 'start', 'SKILL.md'), '---\nname: start\ndescription: Start\n---\nStart body\n')
  writeFileSync(join(root, 'studio', 'scripts', 'helper.sh'), '#!/bin/sh\necho helper\n')
  writeFileSync(join(root, 'studio', 'project.yaml'), 'schema_version: 1\nframework:\n  version: 1.3.0\n')
  writeFileSync(join(root, 'studio', 'runtime-manifest.json'), '{"files":[]}\n')
  writeFileSync(join(root, 'dist', 'cli.js'), '// cli\n')
  writeFileSync(join(root, 'dist', 'cli.d.ts'), '// declaration only\n')
  writeFileSync(join(root, 'dist', 'workspace', 'init.js'), '// init\n')
  return root
}

describe('workspace initialization', () => {
  it('copies the packaged runtime and template config into a fresh project', () => {
    const packageRoot = fixturePackage()
    const target = join(temp('dsh-game-studio-target-'), 'new-game')
    const result = initializeWorkspace({ target, packageRoot })
    assert.equal(result.alreadyInitialized, false)
    assert.equal(result.version, '1.2.3')
    assert.equal(result.copied.includes('project.yaml'), true)
    assert.equal(result.copied.includes('.dsh/skills/start/SKILL.md'), true)
    assert.equal(result.copied.includes('.dsh/runtime/cli.js'), true)
    assert.equal(result.copied.includes('.dsh/runtime/cli.d.ts'), false)
    assert.equal(result.copied.includes(STUDIO_LAUNCHER), true)
    assert.equal(existsSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md')), true)
    assert.equal(existsSync(join(target, '.dsh', 'runtime', 'workspace', 'init.js')), true)
    assert.equal(existsSync(join(target, '.dsh', 'runtime', 'cli.d.ts')), false)
    assert.equal(existsSync(join(target, '.dsh', 'project.yaml')), false)
    assert.match(readFileSync(join(target, STUDIO_LAUNCHER), 'utf8'), /\.\.\/runtime\/cli\.js/u)
    assert.match(readFileSync(join(target, 'project.yaml'), 'utf8'), /schema_version: 1/u)
    assert.deepEqual(readStudioMarker(target), { name: 'dsh-game-studio', schemaVersion: 1, version: '1.2.3' })
    assert.equal(isInitializedStudio(target), true)
  })

  it('is idempotent and never overwrites project files by default', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-target-')
    mkdirSync(join(target, '.dsh', 'skills', 'start'), { recursive: true })
    writeFileSync(join(target, 'project.yaml'), '# my game\nschema_version: 1\n')
    writeFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), '# customized by the project\n')
    initializeWorkspace({ target, packageRoot })
    assert.equal(readFileSync(join(target, 'project.yaml'), 'utf8'), '# my game\nschema_version: 1\n')
    assert.equal(readFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'utf8'), '# customized by the project\n')
    const second = initializeWorkspace({ target, packageRoot })
    assert.equal(second.alreadyInitialized, true)
    assert.deepEqual(second.copied, [])
    assert.ok(second.skippedExisting.includes('project.yaml'))
    assert.ok(second.skippedExisting.includes(STUDIO_MARKER))
    assert.equal(readFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'utf8'), '# customized by the project\n')
  })

  it('does not touch disk in dry-run mode', () => {
    const packageRoot = fixturePackage()
    const target = join(temp('dsh-game-studio-dry-'), 'absent')
    const result = initializeWorkspace({ target, packageRoot, dryRun: true })
    assert.equal(result.dryRun, true)
    assert.equal(result.copied.includes(STUDIO_MARKER), true)
    assert.equal(existsSync(target), false)
  })

  it('refreshes managed runtime files only when requested', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-refresh-')
    initializeWorkspace({ target, packageRoot })
    writeFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'edited\n')
    writeFileSync(join(target, '.dsh', 'runtime', 'cli.js'), '// old runtime\n')
    writeFileSync(join(target, 'project.yaml'), '# keep user config\n')
    const refreshed = initializeWorkspace({ target, packageRoot, refresh: true })
    assert.equal(refreshed.runtimeRefreshed, true)
    assert.equal(readFileSync(join(target, '.dsh', 'runtime', 'cli.js'), 'utf8'), '// cli\n')
    assert.match(readFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'utf8'), /Start body/u)
    assert.equal(readFileSync(join(target, 'project.yaml'), 'utf8'), '# keep user config\n')
  })

  it('reports local studio status', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-status-')
    const before = studioStatus(target)
    assert.equal(before.initialized, false)
    initializeWorkspace({ target, packageRoot })
    const after = studioStatus(target)
    assert.equal(after.initialized, true)
    assert.equal(after.version, '1.2.3')
    assert.equal(after.rigor, 'minimal')
    assert.equal(after.skillsInstalled, 1)
  })
})
