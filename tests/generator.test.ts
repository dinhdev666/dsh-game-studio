import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { findBrokenRelativeLinks, findUnshippedRootReferences } from '../scripts/lib/content-checks.js'
import { sha256, walkFiles } from '../scripts/lib/fs-tree.js'
import { checkOutputPlan, hasOutputDrift, writeOutputPlanTransactionally, type OutputPlan, type TransactionIo } from '../scripts/lib/studio-output.js'
import {
  historicalHookDoc,
  postRewrite,
  rewriteMarkdown,
  rewritePreExec,
  rewriteProjectDoc,
  UPSTREAM_ONLY_BANNER,
} from '../scripts/port-upstream.js'
import { useTemporaryDirectories } from './helpers.js'

const ROOT = process.cwd()
const temporary = useTemporaryDirectories()

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8')
}

describe('generator transforms', () => {
  it('defines the next-step rewrite once and keeps both replacements live', () => {
    const keys = [...read('scripts/port-upstream.ts').matchAll(/['"]skills\/next-step\/SKILL\.md['"]\s*:/gu)]
    assert.equal(keys.length, 1, 'POST_REWRITES must define skills/next-step/SKILL.md once')
    const upstream = [
      '4. Stories exist → the list below was printed by `.claude/scripts/story-status.sh`',
      '   before you read this skill: one line per unfinished story, **already in',
      "   the route's order**",
      '',
      '!`bash "${CLAUDE_SKILL_DIR}/../../scripts/story-status.sh"`',
      '',
      'Run it exactly as written, here and below: from the project root, with the',
      'relative path — no absolute path, no `cd`, no `2>&1`. This skill\'s permission',
      'grant matches that form; any other asks the user to approve it.',
    ].join('\n')
    let body = rewritePreExec(upstream, 'next-step')
    body = rewriteMarkdown(body, { kind: 'skill', skillName: 'next-step', relPath: 'skills/next-step/SKILL.md' })
    body = postRewrite(body, 'skills/next-step/SKILL.md')
    assert.doesNotMatch(body, /was printed by .* before you read this skill/u)
    assert.doesNotMatch(body, /before you read this skill/u)
    assert.match(body, /DSH does not pre-approve commands for a skill/u)
    assert.equal((body.match(/bash \.dsh\/scripts\/story-status\.sh/gu) ?? []).length, 1)
    assert.doesNotMatch(body, /\.claude\//u)
  })

  it('links the historical-page banner to the sibling docs page', () => {
    assert.ok(UPSTREAM_ONLY_BANNER.includes('[DSH differences](../dsh-differences.md)'))
    const output = historicalHookDoc('# Hook\n\nBody.\n')
    assert.ok(output.includes('[DSH differences](../dsh-differences.md)'))
    assert.equal(output.includes('[DSH differences](dsh-differences.md)'), false)
  })

  it('replaces unshipped UPGRADING references in active docs and skills', () => {
    const effectsSource = [
      'Nothing is downloaded or changed; upgrading stays your',
      '> call (`UPGRADING.md`).',
      '| `version` | created the project (or was last updated to — see `UPGRADING.md`). |',
      'version the project came from; `UPGRADING.md` is the upgrade path.',
    ].join('\n')
    const effects = postRewrite(effectsSource, 'docs/effects-map.md')
    assert.equal(effects.includes('UPGRADING.md'), false)
    assert.ok(effects.includes('run `init --refresh`'))

    const startSource = [
      '`git remote rename origin template`, then `git remote add origin <your repo URL>`. `UPGRADING.md`',
      'pulls updates from `template`; skip its own `git remote add template` step, since that remote now',
      'exists.',
    ].join('\n')
    const start = postRewrite(startSource, 'skills/start/SKILL.md')
    assert.equal(start.includes('UPGRADING.md'), false)
    assert.ok(start.includes('init --refresh'))
  })

  it('rewrites the migration guide upgrade pointer without dropping its warning', () => {
    const source = [
      '# Migration Guide: v1.0 → v1.1 project.yaml',
      '',
      'This guide covers converting an **existing project\'s config files** to',
      '`project.yaml`. It is distinct from the template-diff instructions in',
      '[UPGRADING.md](../UPGRADING.md) — that file tells you which *skill and agent',
      'files* changed between releases and whether they\'re safe to overwrite.',
      '',
      'every skill and hook falls back to the legacy files for any key',
      "`project.yaml` doesn't have, so the two can coexist indefinitely.",
      '',
      '[Configuration section of the README](../README.md#configuration)',
    ].join('\n')
    const output = rewriteProjectDoc(source, 'docs/migration-guide-v1.1.md')
    assert.equal(output.includes('UPGRADING.md'), false)
    assert.ok(output.includes('init --refresh'))
    assert.ok(output.includes('safe to overwrite'))
  })

  it('documents opt-in guard decision auditing in the effects map', () => {
    const output = postRewrite('# project.yaml — Effects Map\n\n## updates.check\n\nExisting text.\n\n---\n\n## next\n', 'docs/effects-map.md')
    assert.ok(output.includes('## features.guard_audit'))
    assert.ok(output.includes('original to DSH Game Studio'))
    assert.ok(output.includes('§') === false)
    for (const required of ['DSH_GAME_STUDIO_GUARD_AUDIT', 'production/session-logs/guard-audit.jsonl', 'guard-audit.jsonl.1', '256 KiB', '`on` | `off` | `true` | `false` | `yes` | `no` | `1` | `0`']) {
      assert.ok(output.includes(required), `effects map guard audit section missing ${required}`)
    }
    assert.ok(output.indexOf('## features.guard_audit') < output.indexOf('## updates.check'))
  })
})

describe('generated Markdown checks', () => {
  it('resolves local links and ignores external links, anchors and fenced samples', () => {
    const files = new Map([
      ['docs/dsh-differences.md', '# Differences\n'],
      ['docs/hooks-reference/hook.md', '# Hook\n\n[DSH differences](../dsh-differences.md)\n\n```md\n[broken](missing.md)\n```\n'],
      ['docs/hooks-reference/old.md', '# Old\n\n[DSH differences](dsh-differences.md)\n'],
    ])
    const issues = findBrokenRelativeLinks(files)
    assert.deepEqual(issues, [{ file: 'docs/hooks-reference/old.md', target: 'dsh-differences.md' }])
    const ignored = new Map([
      ['docs/page.md', '[external](https://example.com/x) [anchor](#section) [absolute](/docs/x.md) [mail](mailto:x@example.com)'],
    ])
    assert.deepEqual(findBrokenRelativeLinks(ignored), [])
  })

  it('detects unshipped root guides without matching similarly named files', () => {
    assert.deepEqual(findUnshippedRootReferences('Run `UPGRADING.md` first.'), ['UPGRADING.md'])
    assert.deepEqual(findUnshippedRootReferences('See [upgrade](../UPGRADING.md).'), ['UPGRADING.md'])
    assert.deepEqual(findUnshippedRootReferences('Read UPGRADING.md.bak or MYUPGRADING.md.'), [])
  })
})

describe('transactional studio writes', () => {
  function seed(root: string): OutputPlan {
    const studioDir = join(root, 'studio')
    mkdirSync(join(studioDir, 'old'), { recursive: true })
    writeFileSync(join(studioDir, 'old.md'), 'old\n')
    writeFileSync(join(studioDir, 'old', 'stale.md'), 'stale\n')
    writeFileSync(join(root, 'upstream.lock.json'), '{"old":true}\n')
    return {
      repoRoot: root,
      studioDir,
      files: [
        { path: 'new.md', content: 'new\n' },
        { path: 'nested/file.md', content: 'nested\n', mode: 0o755 },
      ],
      rootFiles: [{ path: 'upstream.lock.json', content: '{"version":"new"}\n' }],
    }
  }

  it('replaces the tree and root files without leaving staging directories', () => {
    const root = temporary.temp('dsh-generator-transaction-')
    const plan = seed(root)
    writeOutputPlanTransactionally(plan)
    assert.equal(readFileSync(join(plan.studioDir, 'new.md'), 'utf8'), 'new\n')
    assert.equal(existsSync(join(plan.studioDir, 'old.md')), false)
    assert.equal(existsSync(join(plan.studioDir, 'old', 'stale.md')), false)
    assert.equal(readFileSync(join(root, 'upstream.lock.json'), 'utf8'), '{"version":"new"}\n')
    assert.equal(readdirSync(root).filter((entry) => entry.startsWith('.studio-')).length, 0)
  })

  it('restores the previous tree and lock when a rename fails at any commit step', () => {
    for (let failAt = 1; failAt <= 4; failAt += 1) {
      const root = temporary.temp(`dsh-generator-rollback-${failAt}-`)
      const plan = seed(root)
      let calls = 0
      const io: TransactionIo = {
        renameSync: (from, to) => {
          calls += 1
          if (calls === failAt) throw new Error(`injected rename failure ${failAt}`)
          renameSync(from, to)
        },
      }
      assert.throws(() => writeOutputPlanTransactionally(plan, io), /injected rename failure/u)
      assert.equal(readFileSync(join(plan.studioDir, 'old.md'), 'utf8'), 'old\n', `failAt=${failAt}: old file restored`)
      assert.equal(readFileSync(join(plan.studioDir, 'old', 'stale.md'), 'utf8'), 'stale\n', `failAt=${failAt}: old tree restored`)
      assert.equal(existsSync(join(plan.studioDir, 'new.md')), false, `failAt=${failAt}: new tree removed`)
      assert.equal(readFileSync(join(root, 'upstream.lock.json'), 'utf8'), '{"old":true}\n', `failAt=${failAt}: lock restored`)
      assert.equal(readdirSync(root).filter((entry) => entry.startsWith('.studio-')).length, 0, `failAt=${failAt}: no staging residue`)
    }
  })

  it('reports drift without writing files', () => {
    const root = temporary.temp('dsh-generator-drift-')
    const plan = seed(root)
    mkdirSync(plan.studioDir, { recursive: true })
    writeFileSync(join(plan.studioDir, 'new.md'), 'new\n')
    writeFileSync(join(plan.studioDir, 'nested-file'), 'wrong\n')
    const before = readdirSync(plan.studioDir).sort()
    const drift = checkOutputPlan(plan)
    assert.equal(hasOutputDrift(drift), true)
    assert.deepEqual(drift.missing, ['nested/file.md'])
    assert.deepEqual(drift.extra, ['nested-file', 'old.md', 'old/stale.md'].sort())
    assert.deepEqual(drift.rootChanged, ['upstream.lock.json'])
    assert.deepEqual(readdirSync(plan.studioDir).sort(), before)
    assert.equal(readFileSync(join(root, 'upstream.lock.json'), 'utf8'), '{"old":true}\n')
  })
})

describe('generator --check mode', () => {
  const UPSTREAM_SKILLS = join(ROOT, 'refers', 'Claude-Code-Game-Studios', '.claude', 'skills')

  it('reports current or stale output without writing studio files or the lock', {
    skip: existsSync(UPSTREAM_SKILLS) ? false : 'ignored upstream checkout is not present',
  }, () => {
    const snapshot = (): string => {
      const studioFiles = walkFiles(join(ROOT, 'studio')).map((file) => `${file}:${sha256(readFileSync(join(ROOT, 'studio', file)))}`)
      return JSON.stringify({ studioFiles, lock: sha256(readFileSync(join(ROOT, 'upstream.lock.json'))) })
    }
    const before = snapshot()
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/port-upstream.ts', '--check'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    assert.ok(result.status === 0 || result.status === 1, `unexpected exit ${String(result.status)}: ${result.stderr}`)
    if (result.status === 0) assert.match(result.stdout, /catalog is current/u)
    else assert.match(result.stderr, /generated output is out of date/u)
    assert.equal(snapshot(), before, '--check modified studio/ or upstream.lock.json')
  })

  it('generates deterministically under a non-English locale', {
    skip: existsSync(UPSTREAM_SKILLS) ? false : 'ignored upstream checkout is not present',
  }, () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/port-upstream.ts', '--check'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, LANG: 'cs_CZ.UTF-8', LC_ALL: 'cs_CZ.UTF-8' },
    })
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`)
  })
})
