import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { collectCommits, validateCommitMessage } from '../scripts/check-commit-messages.js'

const CHECKER_SCRIPT = fileURLToPath(new URL('../scripts/check-commit-messages.ts', import.meta.url))
const temporary: string[] = []
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function codes(message: string): string[] {
  return validateCommitMessage(message).issues.map((issue) => issue.code)
}

describe('Conventional Commit message validation', () => {
  it('accepts the documented examples and scoped or unscoped headers', () => {
    const examples = [
      'feat(skills): expose the studio catalog through the native DSH provider',
      'fix(config): fall back to minimal rigor for invalid values',
      'docs(readme): document local plugin installation and first-run setup',
      'refactor(hooks): share project-scoped advisory formatting',
      'test(cli): cover idempotent workspace initialization',
      'build(deps): update TypeScript to 5.9.3',
      'feat: add independent game-studio features',
      'revert: restore the previous catalog layout',
    ]
    for (const message of examples) {
      const result = validateCommitMessage(message)
      assert.equal(result.valid, true, `${message}: ${JSON.stringify(result.issues)}`)
      assert.equal(result.breaking, false)
    }
    const parsed = validateCommitMessage('feat(skills): expose the studio catalog through the native DSH provider')
    assert.equal(parsed.type, 'feat')
    assert.equal(parsed.scope, 'skills')
  })

  it('accepts bodies, issue trailers, sign-off, and complete breaking changes', () => {
    const body = [
      'feat(cli): add project status command',
      '',
      'Show stage, rigor and installed skill count without writing any files.',
      'The command reads the same marker as the Host guardrails.',
      '',
      'Refs: #42',
      'Signed-off-by: Example Developer <dev@example.com>',
    ].join('\n')
    assert.deepEqual(codes(body), [])
    const breaking = [
      'feat(config)!: rename the rigor key to review depth',
      '',
      'BREAKING CHANGE: modes.rigor is now modes.review_depth. Existing project',
      'files must rename the key; the resolver reports the old key.',
    ].join('\n')
    const result = validateCommitMessage(breaking)
    assert.equal(result.valid, true, JSON.stringify(result.issues))
    assert.equal(result.breaking, true)
  })

  it('rejects headers without a valid type, scope, description, or allowed type', () => {
    assert.ok(codes('update files').includes('header-format'))
    assert.ok(codes('Feat(UI): add stuff').includes('header-format'))
    assert.ok(codes('feat(UI): add stuff').includes('header-format'))
    assert.ok(codes('feat(Skills): add stuff').includes('header-format'))
    assert.ok(codes('feat:add stuff').includes('header-format'))
    assert.ok(codes('feature: add stuff').includes('type'))
    assert.ok(codes('feat: Add stuff').includes('description-case'))
    assert.ok(codes('fix: Fixed the bug.').includes('description-case'))
    assert.ok(codes('fix: Fixed the bug.').includes('description-period'))
    assert.ok(codes('fix: correct bug.').includes('description-period'))
  })

  it('enforces the 72-character header and body line limits', () => {
    const longHeader = `feat: ${'a'.repeat(72)}`
    assert.deepEqual(codes(longHeader), ['header-length'])
    const exactly72 = `feat: ${'a'.repeat(66)}`
    assert.equal(exactly72.length, 72)
    assert.deepEqual(codes(exactly72), [])
    const longBody = ['docs: explain the workflow', '', 'b'.repeat(73)].join('\n')
    assert.deepEqual(codes(longBody), ['line-length'])
    const exactBody = ['docs: explain the workflow', '', 'b'.repeat(72)].join('\n')
    assert.deepEqual(codes(exactBody), [])
  })

  it('requires exactly one blank line before the body and clean whitespace', () => {
    assert.ok(codes('docs: explain workflow\nBody on next line').includes('body-separation'))
    assert.ok(codes('docs: explain workflow\n\n\nBody after two blanks').includes('body-separation'))
    assert.ok(codes('docs: explain workflow  ').includes('header-whitespace'))
    assert.ok(codes('docs: explain workflow\n\nBody with trailing space ').includes('line-whitespace'))
  })

  it('requires both the breaking marker and a descriptive uppercase footer', () => {
    assert.deepEqual(codes('feat!: change resolver precedence'), ['breaking-footer'])
    assert.ok(codes('feat: change resolver precedence\n\nBREAKING CHANGE: precedence changes').includes('breaking-marker'))
    assert.ok(codes('feat!: change resolver precedence\n\nBREAKING CHANGE:').includes('breaking-description'))
    assert.ok(codes('feat!: change resolver precedence\n\nbreaking change: not uppercase').includes('breaking-footer'))
  })

  it('rejects GitHub default merge messages and accepts a conventional merge commit', () => {
    const generated = 'Merge pull request #1 from dinhdev666/feat/initial-plugin'
    assert.deepEqual(codes(generated), ['header-format'])
    const corrected = [
      'feat(studio): integrate initial plugin release (#1)',
      '',
      'Integrate the initial DSH Game Studio plugin from PR #1, including',
      'the native DSH runtime, studio catalog, localizations, and CI.',
    ].join('\n')
    assert.deepEqual(codes(corrected), [])
  })
})

describe('Git range collection used by CI', () => {
  it('collects commits oldest first and exposes merge commits to validation', () => {
    const repo = mkdtempSync(join(tmpdir(), 'dsh-game-studio-commits-'))
    temporary.push(repo)
    const git = (args: string[]): void => {
      const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, encoding: 'utf8' })
      assert.equal(result.status, 0, result.stderr)
    }
    git(['init', '-q', '-b', 'main'])
    writeFileSync(join(repo, 'file.txt'), 'one\n')
    git(['add', 'file.txt'])
    git(['commit', '-q', '-m', 'feat: add first file'])
    writeFileSync(join(repo, 'file.txt'), 'two\n')
    git(['add', 'file.txt'])
    git(['commit', '-q', '-m', 'fix: update file contents', '-m', 'Clarify the value for downstream checks.'])
    const collected = collectCommits('HEAD~1..HEAD', repo)
    assert.equal(collected.length, 1)
    assert.equal(collected[0]?.parents.length, 1)
    assert.equal(validateCommitMessage(collected[0]?.message ?? '').valid, true)
    assert.match(collected[0]?.message ?? '', /^fix: update file contents\n\nClarify/u)

    git(['checkout', '-q', '-b', 'feature'])
    writeFileSync(join(repo, 'feature.txt'), 'feature\n')
    git(['add', 'feature.txt'])
    git(['commit', '-q', '-m', 'docs: add feature notes'])
    git(['checkout', '-q', 'main'])
    writeFileSync(join(repo, 'main.txt'), 'main\n')
    git(['add', 'main.txt'])
    git(['commit', '-q', '-m', 'chore: add main notes'])
    git(['merge', '-q', '--no-ff', 'feature', '-m', 'Merge branch feature'])
    const history = collectCommits('HEAD~3..HEAD', repo)
    assert.equal(history.length, 4)
    assert.deepEqual(history.map((commit) => commit.parents.length), [1, 1, 1, 2])
    assert.equal(history[0]?.message.startsWith('fix: update file contents'), true)
    assert.ok(validateCommitMessage(history[3]?.message ?? '').issues.some((issue) => issue.code === 'header-format'))
  })

  it('reports an invalid range and treats an unborn HEAD as empty', () => {
    const repo = mkdtempSync(join(tmpdir(), 'dsh-game-studio-unborn-'))
    temporary.push(repo)
    const init = spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo, encoding: 'utf8' })
    assert.equal(init.status, 0, init.stderr)
    assert.deepEqual(collectCommits('HEAD', repo), [])
    assert.throws(() => collectCommits('no-such-ref..HEAD', repo), /git rev-list failed/u)
    assert.throws(() => collectCommits('--all', repo), /invalid revision range/u)
  })
})

describe('commit message CLI used by workflow', () => {
  function runChecker(args: string[]): ReturnType<typeof spawnSync> & { stdout: string; stderr: string } {
    return spawnSync(process.execPath, ['--import', 'tsx', CHECKER_SCRIPT, ...args], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      encoding: 'utf8',
    }) as ReturnType<typeof spawnSync> & { stdout: string; stderr: string }
  }

  it('accepts a valid pull request squash title with its number suffix', () => {
    const result = runChecker(['--message', 'fix(ci): enforce conventional commits on merge commits (#2)'])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /PASS message: fix\(ci\): enforce conventional commits on merge commits \(#2\)/u)
  })

  it('rejects the default GitHub merge subject in message mode', () => {
    const result = runChecker(['--message', 'Merge pull request #1 from dinhdev666/feat/initial-plugin'])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /FAIL message: Merge pull request #1/u)
    assert.match(result.stderr, /\[header-format\]/u)
  })
})
