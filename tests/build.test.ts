import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  loadPackageManifest,
  loadUpstreamLock,
  UPSTREAM_METADATA,
  upstreamLicenseText,
  upstreamLockText,
} from '../scripts/lib/upstream-meta.js'

const ROOT = process.cwd()

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8')
}

describe('shared project metadata', () => {
  it('keeps the lock file and packaged notice aligned with the canonical upstream metadata', () => {
    const lock = loadUpstreamLock(ROOT)
    assert.deepEqual(lock, UPSTREAM_METADATA)
    assert.equal(read('upstream.lock.json'), upstreamLockText(UPSTREAM_METADATA))
    const notice = read('THIRD_PARTY_NOTICES.md')
    for (const value of [lock.name, lock.repository, lock.version, lock.commit, lock.copyright]) {
      assert.ok(notice.includes(value), `notice is missing ${value}`)
    }
    assert.ok(notice.includes(upstreamLicenseText(lock)), 'notice is missing the full upstream MIT text')
    assert.ok(/skills, role cards, rules, templates, helper scripts, QA harness and project scaffold/iu.test(notice))
  })

  it('derives package expectations from package.json and ships the notice', () => {
    const manifest = loadPackageManifest(ROOT)
    assert.equal(manifest.name, 'dsh-game-studio')
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/u)
    assert.ok(manifest.files.includes('THIRD_PARTY_NOTICES.md'))
    assert.ok(manifest.files.includes('upstream.lock.json'))
    const readme = read('README.md')
    assert.ok(readme.includes('THIRD_PARTY_NOTICES.md'))
    assert.ok(readme.includes('## License and attribution'))
  })

  it('declares the DSH 0.4 release line supported by the plugin runtime', () => {
    const manifest = loadPackageManifest(ROOT)
    assert.equal(manifest.engines.dsh, '^0.4.0-alpha.1')
  })

  it('packs the third-party notice with the distributable files', () => {
    const result = spawnSync('pnpm', ['pack', '--dry-run', '--json'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      shell: process.platform === 'win32',
    })
    assert.equal(result.status, 0, result.stderr)
    const packed = JSON.parse(result.stdout) as { files?: { path?: string }[] }
    assert.ok(packed.files?.some((file) => file.path === 'THIRD_PARTY_NOTICES.md'), 'packed artifact is missing THIRD_PARTY_NOTICES.md')
  })
})

describe('build and CI wiring', () => {
  it('typechecks scripts and tests through the normal check pipeline', () => {
    const config = JSON.parse(read('tsconfig.scripts.json')) as { compilerOptions?: Record<string, unknown>; include?: unknown }
    assert.equal(config.compilerOptions?.noEmit, true)
    assert.deepEqual(config.include, ['scripts/**/*.ts', 'tests/**/*.ts'])
    const manifest = loadPackageManifest(ROOT)
    assert.equal(manifest.scripts['typecheck:scripts'], 'tsc -p tsconfig.scripts.json --noEmit')
    assert.match(manifest.scripts.check ?? '', /pnpm run typecheck:scripts/u)
  })

  it('runs CI on every branch, pins actions, and checks generated drift on multiple operating systems', () => {
    const workflow = read('.github/workflows/ci.yml')
    assert.match(workflow, /push:\s*\n\s*branches:\s*\n\s*-\s*['"]\*\*['"]/u)
    assert.ok(workflow.includes('windows-latest'))
    assert.ok(workflow.includes('macos-latest'))
    assert.ok(workflow.includes('pnpm run upstream:checkout'))
    assert.ok(workflow.includes('pnpm run check:generated'))
    const uses = [...workflow.matchAll(/^\s*uses:\s*(\S+)(?:\s+#.*)?$/gmu)]
    assert.ok(uses.length >= 3)
    for (const match of uses) {
      assert.match(match[1] ?? '', /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[a-f0-9]{40}$/u, `unpinned action: ${match[1] ?? ''}`)
    }
  })
})
