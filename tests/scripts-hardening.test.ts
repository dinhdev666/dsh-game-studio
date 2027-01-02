import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fetchOne } from '../scripts/fetch-upstream.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()
const ROOT = resolve(import.meta.dirname, '..')

function git(cwd: string, args: readonly string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout.trim()
}

describe('script hardening', () => {
  it('walks files in codepoint order under a non-English locale', () => {
    const root = temporary.temp('dsh-locale-sort-')
    for (const name of ['roblox-characters', 'roblox-datastores', 'alpha', 'Zulu']) {
      mkdirSync(join(root, name))
      writeFileSync(join(root, name, 'SKILL.md'), 'x\n')
    }
    const script = [
      "import { walkFiles } from './scripts/lib/fs-tree.ts'",
      'process.stdout.write(walkFiles(process.argv[1]).join(","))',
    ].join('; ')
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script, root], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, LANG: 'cs_CZ.UTF-8', LC_ALL: 'cs_CZ.UTF-8' },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, 'Zulu/SKILL.md,alpha/SKILL.md,roblox-characters/SKILL.md,roblox-datastores/SKILL.md')
  })

  it('cleans a dirty pinned upstream checkout instead of reusing it', () => {
    const root = temporary.temp('dsh-upstream-dirty-')
    git(root, ['init', '-b', 'main'])
    git(root, ['config', 'user.email', 'test@example.com'])
    git(root, ['config', 'user.name', 'Test'])
    mkdirSync(join(root, 'sentinel'))
    writeFileSync(join(root, 'sentinel', 'file.txt'), 'tracked\n')
    git(root, ['add', '.'])
    git(root, ['commit', '-m', 'initial'])
    const commit = git(root, ['rev-parse', 'HEAD'])
    writeFileSync(join(root, 'sentinel', 'file.txt'), 'modified\n')
    writeFileSync(join(root, 'untracked.txt'), 'dirty\n')
    fetchOne(root, { name: 'fixture', version: '1.0.0', commit, repository: 'unused' }, 'sentinel')
    assert.equal(git(root, ['status', '--porcelain', '--untracked-files=all']), '')
    assert.equal(git(root, ['rev-parse', 'HEAD']), commit)
    assert.equal(existsSync(join(root, 'untracked.txt')), false)
  })
})
