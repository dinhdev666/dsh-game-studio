import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { runCli } from '../src/cli.js'
import {
  doctorWorkspace,
  initializeWorkspace,
  inspectStudioMarker,
  isInitializedStudio,
  readStudioMarker,
  studioStatus,
  STUDIO_LAUNCHER,
  STUDIO_MARKER,
  STUDIO_SCHEMA_VERSION,
} from '../src/workspace/init.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function temp(prefix: string): string {
  return temporary.temp(prefix)
}

function fixturePackage(): string {
  const root = temp('dsh-game-studio-pkg-')
  mkdirSync(join(root, 'studio', 'skills', 'start'), { recursive: true })
  mkdirSync(join(root, 'studio', 'scripts'), { recursive: true })
  mkdirSync(join(root, 'studio', 'scaffold', 'docs'), { recursive: true })
  mkdirSync(join(root, 'studio', 'scaffold', 'design', 'registry'), { recursive: true })
  mkdirSync(join(root, 'studio', 'scaffold', 'src'), { recursive: true })
  mkdirSync(join(root, 'dist', 'workspace'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dsh-game-studio', version: '1.2.3' }))
  writeFileSync(join(root, 'studio', 'skills', 'start', 'SKILL.md'), '---\nname: start\ndescription: Start\n---\nStart body\n')
  writeFileSync(join(root, 'studio', 'scripts', 'helper.sh'), '#!/bin/sh\necho helper\n')
  writeFileSync(join(root, 'studio', 'project.yaml'), 'schema_version: 1\nframework:\n  version: 1.3.0\n')
  writeFileSync(join(root, 'studio', 'gitignore.template'), 'project.local.yaml\n.dsh/agent-memory/\n')
  writeFileSync(join(root, 'studio', 'gitattributes.template'), '*.sh text eol=lf\n.dsh/**/*.md text eol=lf\n')
  writeFileSync(join(root, 'studio', 'scaffold', 'docs', 'WORKFLOW-GUIDE.md'), '# Project Workflow Guide\n')
  writeFileSync(join(root, 'studio', 'scaffold', 'docs', 'AGENTS.md'), '# Docs Directory\n')
  writeFileSync(join(root, 'studio', 'scaffold', 'design', 'AGENTS.md'), '# Design Directory\n')
  writeFileSync(join(root, 'studio', 'scaffold', 'design', 'registry', 'entities.yaml'), 'version: 1\nentities: []\n')
  writeFileSync(join(root, 'studio', 'scaffold', 'src', 'AGENTS.md'), '# Source Directory\n')
  writeFileSync(join(root, 'studio', 'runtime-manifest.json'), '{"files":[]}\n')
  writeFileSync(join(root, 'dist', 'cli.js'), '// cli\n')
  writeFileSync(join(root, 'dist', 'cli.d.ts'), '// declaration only\n')
  writeFileSync(join(root, 'dist', 'workspace', 'init.js'), '// init\n')
  return root
}

function writeManifest(root: string): void {
  const files: Array<{ path: string; source: null; sha256: string; bytes: number; kind: string; origin: string }> = []
  const walk = (dir: string, prefix = ''): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full, rel)
      else if (entry.isFile() && rel !== 'runtime-manifest.json') {
        const data = readFileSync(full)
        files.push({
          path: `studio/${rel}`,
          source: null,
          sha256: createHash('sha256').update(data).digest('hex'),
          bytes: data.byteLength,
          kind: 'fixture',
          origin: 'generated',
        })
      }
    }
  }
  walk(join(root, 'studio'))
  writeFileSync(join(root, 'studio', 'runtime-manifest.json'), `${JSON.stringify({ schemaVersion: 1, files }, null, 2)}\n`)
}

function capture(argv: readonly string[], packageRoot: string): { code: number; stdout: string; stderr: string } {
  let stdout = ''
  let stderr = ''
  const originalOut = process.stdout.write
  const originalErr = process.stderr.write
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  }) as typeof process.stderr.write
  try {
    return { code: runCli(argv, { packageRoot }), stdout, stderr }
  } finally {
    process.stdout.write = originalOut
    process.stderr.write = originalErr
  }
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
    assert.equal(existsSync(join(target, '.dsh', 'scaffold')), false)
    assert.equal(existsSync(join(target, '.dsh', 'gitignore.template')), false)
    assert.equal(result.copied.includes('.gitignore'), true)
    assert.equal(result.copied.includes('.gitattributes'), true)
    assert.equal(result.copied.includes('docs/WORKFLOW-GUIDE.md'), true)
    assert.equal(result.copied.includes('docs/AGENTS.md'), true)
    assert.equal(result.copied.includes('design/AGENTS.md'), true)
    assert.equal(result.copied.includes('design/registry/entities.yaml'), true)
    assert.equal(result.copied.includes('src/AGENTS.md'), true)
    assert.match(readFileSync(join(target, '.gitignore'), 'utf8'), /project\.local\.yaml/u)
    assert.match(readFileSync(join(target, '.gitattributes'), 'utf8'), /\.dsh\/\*\*\/\*\.md/u)
    assert.equal(readFileSync(join(target, 'docs', 'WORKFLOW-GUIDE.md'), 'utf8'), '# Project Workflow Guide\n')
    assert.equal(readFileSync(join(target, 'design', 'registry', 'entities.yaml'), 'utf8'), 'version: 1\nentities: []\n')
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
    writeFileSync(join(target, '.gitignore'), '# keep project ignores\n')
    writeFileSync(join(target, 'docs', 'WORKFLOW-GUIDE.md'), '# keep project workflow notes\n')
    writeFileSync(join(target, 'design', 'registry', 'entities.yaml'), '# keep project entities\n')
    const refreshed = initializeWorkspace({ target, packageRoot, refresh: true })
    assert.equal(refreshed.runtimeRefreshed, true)
    assert.equal(readFileSync(join(target, '.dsh', 'runtime', 'cli.js'), 'utf8'), '// cli\n')
    assert.match(readFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'utf8'), /Start body/u)
    assert.equal(readFileSync(join(target, 'project.yaml'), 'utf8'), '# keep user config\n')
    assert.equal(readFileSync(join(target, '.gitignore'), 'utf8'), '# keep project ignores\n')
    assert.equal(readFileSync(join(target, 'docs', 'WORKFLOW-GUIDE.md'), 'utf8'), '# keep project workflow notes\n')
    assert.equal(readFileSync(join(target, 'design', 'registry', 'entities.yaml'), 'utf8'), '# keep project entities\n')
    assert.ok(refreshed.skippedExisting.includes('.gitignore'))
    assert.ok(refreshed.skippedExisting.includes('docs/WORKFLOW-GUIDE.md'))
    assert.ok(refreshed.skippedExisting.includes('design/registry/entities.yaml'))
  })

  it('never overwrites existing project-facing docs, registries or git templates', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-scaffold-')
    mkdirSync(join(target, 'docs'), { recursive: true })
    mkdirSync(join(target, 'design', 'registry'), { recursive: true })
    writeFileSync(join(target, '.gitignore'), '# existing ignores\n')
    writeFileSync(join(target, '.gitattributes'), '# existing attributes\n')
    writeFileSync(join(target, 'docs', 'WORKFLOW-GUIDE.md'), '# existing workflow\n')
    writeFileSync(join(target, 'design', 'registry', 'entities.yaml'), '# existing entities\n')
    const result = initializeWorkspace({ target, packageRoot })
    assert.equal(readFileSync(join(target, '.gitignore'), 'utf8'), '# existing ignores\n')
    assert.equal(readFileSync(join(target, '.gitattributes'), 'utf8'), '# existing attributes\n')
    assert.equal(readFileSync(join(target, 'docs', 'WORKFLOW-GUIDE.md'), 'utf8'), '# existing workflow\n')
    assert.equal(readFileSync(join(target, 'design', 'registry', 'entities.yaml'), 'utf8'), '# existing entities\n')
    assert.ok(result.skippedExisting.includes('.gitignore'))
    assert.ok(result.skippedExisting.includes('.gitattributes'))
    assert.ok(result.skippedExisting.includes('docs/WORKFLOW-GUIDE.md'))
    assert.ok(result.skippedExisting.includes('design/registry/entities.yaml'))
    // Missing scaffold files are still installed.
    assert.equal(existsSync(join(target, 'docs', 'AGENTS.md')), true)
    assert.equal(existsSync(join(target, 'design', 'AGENTS.md')), true)
    assert.equal(existsSync(join(target, 'src', 'AGENTS.md')), true)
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

  it('refuses to write through a symlinked managed runtime file', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-symlink-file-')
    initializeWorkspace({ target, packageRoot })
    const outside = temp('dsh-game-studio-outside-file-')
    const sentinel = join(outside, 'cli.js')
    writeFileSync(sentinel, 'outside sentinel\n')
    const runtimeFile = join(target, '.dsh', 'runtime', 'cli.js')
    rmSync(runtimeFile)
    symlinkSync(sentinel, runtimeFile)
    assert.throws(() => initializeWorkspace({ target, packageRoot, refresh: true }), /symlink/u)
    assert.equal(readFileSync(sentinel, 'utf8'), 'outside sentinel\n')
    assert.equal(lstatSync(runtimeFile).isSymbolicLink(), true)
  })

  it('refuses to write through a symlinked managed runtime directory', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-symlink-dir-')
    initializeWorkspace({ target, packageRoot })
    const outside = temp('dsh-game-studio-outside-dir-')
    const sentinel = join(outside, 'cli.js')
    writeFileSync(sentinel, 'outside runtime\n')
    const runtimeDir = join(target, '.dsh', 'runtime')
    rmSync(runtimeDir, { recursive: true, force: true })
    symlinkSync(outside, runtimeDir, 'dir')
    assert.throws(() => initializeWorkspace({ target, packageRoot, refresh: true }), /symlink/u)
    assert.equal(readFileSync(sentinel, 'utf8'), 'outside runtime\n')
    assert.equal(existsSync(join(outside, 'workspace', 'init.js')), false)
  })

  it('refuses a dangling root-file symlink and never creates its target', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-dangling-')
    const outside = temp('dsh-game-studio-dangling-target-')
    const danglingTarget = join(outside, 'created-ignore')
    symlinkSync(danglingTarget, join(target, '.gitignore'))
    assert.throws(() => initializeWorkspace({ target, packageRoot }), /symlink/u)
    assert.equal(existsSync(danglingTarget), false)
    assert.equal(lstatSync(join(target, '.gitignore')).isSymbolicLink(), true)
    assert.equal(existsSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md')), false)
  })

  it('prunes only previously managed files on refresh and preserves user and QA state', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-prune-')
    initializeWorkspace({ target, packageRoot })
    mkdirSync(join(target, '.dsh', 'skills', 'custom'), { recursive: true })
    mkdirSync(join(target, '.dsh', 'qa-state'), { recursive: true })
    writeFileSync(join(target, '.dsh', 'skills', 'custom', 'SKILL.md'), 'user skill\n')
    writeFileSync(join(target, '.dsh', 'qa-state', 'records.json'), '{"schemaVersion":1,"entries":{}}\n')
    rmSync(join(packageRoot, 'studio', 'skills', 'start'), { recursive: true })
    rmSync(join(packageRoot, 'dist', 'workspace', 'init.js'))
    const result = initializeWorkspace({ target, packageRoot, refresh: true })
    assert.equal(existsSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md')), false)
    assert.equal(existsSync(join(target, '.dsh', 'runtime', 'workspace', 'init.js')), false)
    assert.ok(result.plan.removed.includes('.dsh/skills/start/SKILL.md'))
    assert.ok(result.plan.removed.includes('.dsh/runtime/workspace/init.js'))
    assert.equal(readFileSync(join(target, '.dsh', 'skills', 'custom', 'SKILL.md'), 'utf8'), 'user skill\n')
    assert.equal(readFileSync(join(target, '.dsh', 'qa-state', 'records.json'), 'utf8'), '{"schemaVersion":1,"entries":{}}\n')
    assert.equal(result.runtimeRefreshed, true)
  })

  it('reports dry-run refresh plans without writing, pruning, or claiming a runtime refresh', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-dry-refresh-')
    initializeWorkspace({ target, packageRoot })
    rmSync(join(packageRoot, 'studio', 'skills', 'start'), { recursive: true })
    const dry = initializeWorkspace({ target, packageRoot, refresh: true, dryRun: true })
    assert.equal(dry.runtimeRefreshed, false)
    assert.ok(dry.plan.removed.includes('.dsh/skills/start/SKILL.md'))
    assert.equal(existsSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md')), true)
    const cliDry = capture(['init', '--target', target, '--refresh', '--dry-run', '--json'], packageRoot)
    assert.equal(cliDry.code, 0, cliDry.stderr)
    const cliResult = JSON.parse(cliDry.stdout) as { runtimeRefreshed: boolean; plan: { removed: string[] }; migration: { to: number } }
    assert.equal(cliResult.runtimeRefreshed, false)
    assert.ok(cliResult.plan.removed.includes('.dsh/skills/start/SKILL.md'))
    assert.equal(cliResult.migration.to, STUDIO_SCHEMA_VERSION)
    const applied = initializeWorkspace({ target, packageRoot, refresh: true })
    assert.equal(applied.runtimeRefreshed, true)
    assert.deepEqual(applied.plan, dry.plan)
    assert.equal(existsSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md')), false)
  })

  it('validates marker schema versions and rejects newer incompatible workspaces', () => {
    const packageRoot = fixturePackage()
    const current = temp('dsh-game-studio-marker-current-')
    mkdirSync(join(current, '.dsh'), { recursive: true })
    writeFileSync(join(current, STUDIO_MARKER), JSON.stringify({ name: 'dsh-game-studio', schemaVersion: STUDIO_SCHEMA_VERSION, version: '1.2.3' }))
    assert.equal(inspectStudioMarker(current).status, 'valid')
    assert.deepEqual(readStudioMarker(current), { name: 'dsh-game-studio', schemaVersion: STUDIO_SCHEMA_VERSION, version: '1.2.3' })

    const older = temp('dsh-game-studio-marker-older-')
    mkdirSync(join(older, '.dsh'), { recursive: true })
    writeFileSync(join(older, STUDIO_MARKER), JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 0, version: '1.0.0' }))
    assert.equal(inspectStudioMarker(older).status, 'migratable')
    assert.equal(readStudioMarker(older)?.schemaVersion, 0)

    const future = temp('dsh-game-studio-marker-future-')
    mkdirSync(join(future, '.dsh'), { recursive: true })
    writeFileSync(join(future, STUDIO_MARKER), JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 99, version: '9.9.9' }))
    assert.equal(inspectStudioMarker(future).status, 'future')
    assert.match(inspectStudioMarker(future).reason ?? '', /newer|unsupported/iu)
    assert.equal(readStudioMarker(future), undefined)
    assert.equal(isInitializedStudio(future), false)
    assert.throws(() => initializeWorkspace({ target: future, packageRoot, refresh: true }), /schemaVersion|incompatible/iu)

    const malformed = temp('dsh-game-studio-marker-malformed-')
    mkdirSync(join(malformed, '.dsh'), { recursive: true })
    writeFileSync(join(malformed, STUDIO_MARKER), JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 'one', version: '1.0.0' }))
    assert.equal(inspectStudioMarker(malformed).status, 'malformed')
    assert.equal(readStudioMarker(malformed), undefined)
  })

  it('plans and applies the same refresh migration for an older marker', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-migrate-')
    initializeWorkspace({ target, packageRoot })
    const markerPath = join(target, STUDIO_MARKER)
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as Record<string, unknown>
    writeFileSync(markerPath, JSON.stringify({ ...marker, schemaVersion: 0 }))
    const dry = initializeWorkspace({ target, packageRoot, refresh: true, dryRun: true })
    assert.equal(dry.migration.from, 0)
    assert.equal(dry.migration.to, STUDIO_SCHEMA_VERSION)
    assert.equal(dry.migration.required, true)
    const applied = initializeWorkspace({ target, packageRoot, refresh: true })
    assert.deepEqual(applied.migration, dry.migration)
    assert.equal((JSON.parse(readFileSync(markerPath, 'utf8')) as { schemaVersion: number }).schemaVersion, STUDIO_SCHEMA_VERSION)
  })

  it('reports a healthy workspace and read-only integrity failures through doctor', () => {
    const packageRoot = fixturePackage()
    writeManifest(packageRoot)
    const target = temp('dsh-game-studio-doctor-')
    initializeWorkspace({ target, packageRoot })
    const markerPath = join(target, STUDIO_MARKER)
    const before = readFileSync(markerPath, 'utf8')
    const healthy = doctorWorkspace({ target, packageRoot })
    assert.equal(healthy.status, 'healthy')
    assert.equal(healthy.healthy, true)
    assert.deepEqual(healthy.missing, [])
    assert.deepEqual(healthy.modified, [])
    assert.deepEqual(healthy.obsolete, [])
    assert.equal(readFileSync(markerPath, 'utf8'), before)

    writeFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'modified\n')
    writeFileSync(join(target, '.dsh', 'runtime', 'cli.js'), '// tampered runtime\n')
    rmSync(join(target, '.dsh', 'scripts', 'helper.sh'))
    const stale = join(target, '.dsh', 'skills', 'stale', 'SKILL.md')
    mkdirSync(join(target, '.dsh', 'skills', 'stale'), { recursive: true })
    writeFileSync(stale, 'stale\n')
    const marker = JSON.parse(before) as { managedFiles: string[] }
    marker.managedFiles.push('.dsh/skills/stale/SKILL.md')
    writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`)
    const broken = doctorWorkspace({ target, packageRoot })
    assert.equal(broken.status, 'failures')
    assert.equal(broken.healthy, false)
    assert.ok(broken.modified.includes('.dsh/skills/start/SKILL.md'))
    assert.ok(broken.modified.includes('.dsh/runtime/cli.js'))
    assert.ok(broken.missing.includes('.dsh/scripts/helper.sh'))
    assert.ok(broken.obsolete.includes('.dsh/skills/stale/SKILL.md'))
    assert.ok(broken.suggestions.some((line) => /init --refresh/u.test(line)))

    const cli = capture(['doctor', '--target', target, '--json'], packageRoot)
    assert.equal(cli.code, 1, cli.stderr)
    const json = JSON.parse(cli.stdout) as { status: string; modified: string[]; missing: string[]; obsolete: string[] }
    assert.equal(json.status, 'failures')
    assert.ok(json.modified.includes('.dsh/skills/start/SKILL.md'))
    const alias = capture(['verify', '--target', target, '--json'], packageRoot)
    assert.equal(alias.code, 1, alias.stderr)
    assert.equal((JSON.parse(alias.stdout) as { status: string }).status, 'failures')
    const healthyCli = capture(['doctor', '--target', temp('dsh-game-studio-doctor-missing-'), '--json'], packageRoot)
    assert.equal(healthyCli.code, 1)
  })

  it('rejects future markers in hooks and reports them as doctor failures', () => {
    const packageRoot = fixturePackage()
    writeManifest(packageRoot)
    const target = temp('dsh-game-studio-doctor-future-')
    initializeWorkspace({ target, packageRoot })
    const markerPath = join(target, STUDIO_MARKER)
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as Record<string, unknown>
    writeFileSync(markerPath, JSON.stringify({ ...marker, schemaVersion: 99 }))
    const report = doctorWorkspace({ target, packageRoot })
    assert.equal(report.status, 'failures')
    assert.ok(report.errors.some((issue) => issue.path === STUDIO_MARKER && /schemaVersion|newer|compatible/iu.test(issue.reason)))

    const malformed = temp('dsh-game-studio-doctor-malformed-')
    initializeWorkspace({ target: malformed, packageRoot })
    writeFileSync(join(malformed, STUDIO_MARKER), '{"name":"dsh-game-studio","version":"1.0.0","schemaVersion":"one"}')
    const bad = doctorWorkspace({ target: malformed, packageRoot })
    assert.equal(bad.status, 'failures')
    assert.ok(bad.errors.some((issue) => issue.path === STUDIO_MARKER))
  })

  it('bootstraps legacy managed files for refresh and doctor without a marker list', () => {
    const packageRoot = fixturePackage()
    writeManifest(packageRoot)
    const target = temp('dsh-game-studio-legacy-prune-')
    initializeWorkspace({ target, packageRoot })
    const markerPath = join(target, STUDIO_MARKER)
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as Record<string, unknown>
    delete marker.managedFiles
    writeFileSync(markerPath, JSON.stringify(marker))
    mkdirSync(join(target, '.dsh', 'skills', 'stale'), { recursive: true })
    writeFileSync(join(target, '.dsh', 'skills', 'stale', 'SKILL.md'), 'stale\n')
    const legacyManifestPath = join(target, '.dsh', 'runtime-manifest.json')
    const legacyManifest = JSON.parse(readFileSync(legacyManifestPath, 'utf8')) as { files: Array<{ path: string }> }
    legacyManifest.files.push({ path: 'studio/skills/stale/SKILL.md' })
    writeFileSync(legacyManifestPath, `${JSON.stringify(legacyManifest, null, 2)}\n`)

    const before = doctorWorkspace({ target, packageRoot })
    assert.ok(before.obsolete.includes('.dsh/skills/stale/SKILL.md'))
    const refreshed = initializeWorkspace({ target, packageRoot, refresh: true })
    assert.ok(refreshed.plan.removed.includes('.dsh/skills/stale/SKILL.md'))
    assert.equal(existsSync(join(target, '.dsh', 'skills', 'stale', 'SKILL.md')), false)
  })

  it('treats obsolete managed files as warnings while real drift fails', () => {
    const packageRoot = fixturePackage()
    writeManifest(packageRoot)
    const target = temp('dsh-game-studio-doctor-warning-')
    initializeWorkspace({ target, packageRoot })
    const markerPath = join(target, STUDIO_MARKER)
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { managedFiles: string[] }
    mkdirSync(join(target, '.dsh', 'skills', 'stale'), { recursive: true })
    writeFileSync(join(target, '.dsh', 'skills', 'stale', 'SKILL.md'), 'stale\n')
    marker.managedFiles.push('.dsh/skills/stale/SKILL.md')
    writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`)
    const warning = doctorWorkspace({ target, packageRoot })
    assert.equal(warning.status, 'warnings')
    assert.equal(warning.healthy, false)
    assert.deepEqual(warning.obsolete, ['.dsh/skills/stale/SKILL.md'])
    assert.deepEqual(warning.errors, [])
    assert.equal(capture(['verify', '--target', target, '--json'], packageRoot).code, 0)
  })

  it('repairs a malformed marker during plain initialization', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-marker-repair-')
    mkdirSync(join(target, '.dsh'), { recursive: true })
    writeFileSync(join(target, STUDIO_MARKER), '{"name":"dsh-game-studio","schemaVersion":"one","version":"1.0.0"}')
    assert.equal(inspectStudioMarker(target).status, 'malformed')
    const result = initializeWorkspace({ target, packageRoot })
    assert.equal(result.alreadyInitialized, false)
    assert.equal(result.copied.includes(STUDIO_MARKER), true)
    assert.equal(inspectStudioMarker(target).status, 'valid')
    assert.equal(studioStatus(target).initialized, true)
  })

  it('reports a malformed packaged manifest as a doctor failure without false obsolete entries', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-doctor-manifest-')
    initializeWorkspace({ target, packageRoot })
    writeFileSync(join(packageRoot, 'studio', 'runtime-manifest.json'), '{ broken json')
    const report = doctorWorkspace({ target, packageRoot })
    assert.equal(report.status, 'failures')
    assert.equal(report.healthy, false)
    assert.deepEqual(report.obsolete, [])
    assert.ok(report.errors.some((issue) => /manifest/u.test(issue.reason)))
  })

  it('rejects backslash and colon labels so refresh cannot prune outside .dsh', () => {
    const packageRoot = fixturePackage()
    writeManifest(packageRoot)
    const target = temp('dsh-game-studio-label-guard-')
    initializeWorkspace({ target, packageRoot })
    const sentinel = join(target, 'project.yaml')
    writeFileSync(sentinel, '# keep me\n')
    const markerPath = join(target, STUDIO_MARKER)
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { managedFiles: string[] }
    marker.managedFiles.push('.dsh/x\\..\\..\\project.yaml', '.dsh/x:stream')
    writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`)
    initializeWorkspace({ target, packageRoot, refresh: true })
    assert.equal(readFileSync(sentinel, 'utf8'), '# keep me\n')
    const refreshed = JSON.parse(readFileSync(markerPath, 'utf8')) as { managedFiles: string[] }
    assert.equal(refreshed.managedFiles.some((label) => label.includes('\\') || label.includes(':')), false)
  })

  it('creates an opt-in backup before refresh and never overwrites an existing backup', () => {
    const packageRoot = fixturePackage()
    const target = temp('dsh-game-studio-backup-')
    initializeWorkspace({ target, packageRoot })
    writeFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'locally customized\n')
    const backupDir = join(temp('dsh-game-studio-backup-dir-'), 'snapshot')
    const dry = initializeWorkspace({ target, packageRoot, refresh: true, dryRun: true, backup: backupDir })
    assert.equal(dry.backup, backupDir)
    assert.equal(existsSync(backupDir), false)
    const refreshed = initializeWorkspace({ target, packageRoot, refresh: true, backup: backupDir })
    assert.equal(refreshed.backup, backupDir)
    assert.equal(readFileSync(join(backupDir, '.dsh', 'skills', 'start', 'SKILL.md'), 'utf8'), 'locally customized\n')
    assert.equal(existsSync(join(backupDir, STUDIO_MARKER)), true)
    assert.match(readFileSync(join(target, '.dsh', 'skills', 'start', 'SKILL.md'), 'utf8'), /Start body/u)
    assert.throws(() => initializeWorkspace({ target, packageRoot, refresh: true, backup: backupDir }), /backup/u)

    const cliBackup = join(temp('dsh-game-studio-backup-cli-'), 'cli-snapshot')
    const cli = capture(['init', '--target', target, '--refresh', '--backup', cliBackup, '--json'], packageRoot)
    assert.equal(cli.code, 0, cli.stderr)
    assert.equal((JSON.parse(cli.stdout) as { backup?: string }).backup, cliBackup)
    assert.equal(existsSync(join(cliBackup, STUDIO_MARKER)), true)
    const invalid = capture(['init', '--target', target, '--backup', '--json'], packageRoot)
    assert.equal(invalid.code, 2)
  })
})
