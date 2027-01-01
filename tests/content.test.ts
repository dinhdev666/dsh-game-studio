import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { findBrokenRelativeLinks, findUnshippedRootReferences } from '../scripts/lib/content-checks.js'
import { initializeWorkspace } from '../src/workspace/init.js'
import { useTemporaryDirectories } from './helpers.js'

const ROOT = process.cwd()
const temporary = useTemporaryDirectories()

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8')
}

function walk(dir: string, prefix = ''): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) out.push(...walk(join(dir, entry.name), rel))
    else if (entry.isFile()) out.push(rel)
  }
  return out
}

describe('adapted content semantic regressions', () => {
  it('keeps upstream hook-reference pages historical and verbatim', () => {
    const schemaRel = 'studio/docs/hooks-reference/hook-input-schemas.md'
    const schema = read(schemaRel)
    for (const phrase of ['retained verbatim from upstream', 'Claude Code 2.1.63', 'via the `Agent` tool', '.claude/hooks/yaml-helper.sh', 'hook_warn']) {
      assert.ok(schema.includes(phrase), `${schemaRel}: missing ${phrase}`)
    }
    for (const falseClaim of ['DSH 2.1.63', 'via the `subagent` tool (named `Task`', '.dsh/scripts/game-studio.mjs', 'Given to DSH next to the tool result']) {
      assert.equal(schema.includes(falseClaim), false, `${schemaRel}: contains false rewrite ${falseClaim}`)
    }
    const precommitRel = 'studio/docs/hooks-reference/pre-commit-code-quality.md'
    const precommit = read(precommitRel)
    for (const phrase of ['retained verbatim from upstream', '.claude/hooks/yaml-helper.sh', 'resolve_code_root', 'code_root_filter']) {
      assert.ok(precommit.includes(phrase), `${precommitRel}: missing ${phrase}`)
    }
    assert.equal(precommit.includes('.dsh/scripts/game-studio.mjs'), false, `${precommitRel}: sources the Node CLI from bash`)
    for (const file of walk(join(ROOT, 'studio/docs/hooks-reference'))) {
      if (!file.endsWith('.md')) continue
      const text = read(`studio/docs/hooks-reference/${file}`)
      assert.ok(text.includes('retained verbatim from upstream'), `${file}: missing historical banner`)
      assert.equal(text.includes('.dsh/scripts/game-studio.mjs'), false, `${file}: rewritten to invalid DSH helper`)
    }
  })

  it('uses neutral capability guidance in active skills and director gates', () => {
    const nextStep = read('studio/skills/next-step/SKILL.md')
    assert.ok(nextStep.includes('DSH does not pre-approve commands for a skill'))
    assert.equal(/\b(?:this|the) skill['’]s permission grant\b|\bpermission grant matches\b/iu.test(nextStep), false)

    const gates = readdirSync(join(ROOT, 'studio/docs/director-gates')).filter((file) => file.endsWith('.md'))
    assert.ok(gates.length > 0)
    for (const file of gates) {
      const text = read(`studio/docs/director-gates/${file}`)
      assert.equal(/\b(?:Opus|Sonnet|Haiku)\b|Model tier:/u.test(text), false, `${file}: still names an upstream model tier`)
      assert.match(text, /Capability tier:/u, `${file}: missing neutral capability tier`)
    }

    const hooks = read('studio/docs/hooks-reference.md')
    for (const stale of [
      'file and path checks before a write or commit;',
      'configuration and schema observations;',
      'session-state and checkpoint reminders;',
      'asset and registry observations where the project enables them.',
      'the runtime prefix normalized to',
    ]) {
      assert.equal(hooks.includes(stale), false, `hooks-reference.md: stale broad guardrail claim: ${stale}`)
    }
    for (const guardrail of ['Path-rule advisories', 'Read guard', 'Shell and path safety', 'Generated-runtime protection', 'Commit validation', 'Write guard', 'Registry guard', 'Asset validation', 'Skill-change advisories', 'Shell advisories', 'Workspace context', 'Lifecycle audit', 'Session checkpoint archive']) {
      assert.ok(hooks.includes(guardrail), `hooks-reference.md: missing active guardrail ${guardrail}`)
    }
  })

  it('keeps next-step free of pre-injected story wording and invokes story-status once', () => {
    const nextStep = read('studio/skills/next-step/SKILL.md')
    assert.equal(/was printed by .*before you read this skill/u.test(nextStep), false)
    assert.equal(nextStep.includes('before you read this skill'), false)
    assert.equal((nextStep.match(/bash \.dsh\/scripts\/story-status\.sh/gu) ?? []).length, 1)
    assert.match(nextStep, /DSH does not pre-approve commands for a skill/u)
  })

  it('links generated pages to existing files and avoids unshipped upgrade guides', () => {
    const markdown = walk(join(ROOT, 'studio')).filter((file) => file.endsWith('.md'))
    const files = new Map<string, string>()
    for (const file of walk(join(ROOT, 'studio'))) {
      if (!file.endsWith('.md')) files.set(file, '')
    }
    for (const file of markdown) files.set(file, read(`studio/${file}`))
    const studioFiles = new Map([...files].filter(([file]) => !file.startsWith('scaffold/')))
    assert.deepEqual(findBrokenRelativeLinks(studioFiles), [])
    for (const [file, text] of files) {
      assert.deepEqual(findUnshippedRootReferences(text), [], `${file}: references an unshipped root guide`)
    }
    for (const file of markdown.filter((path) => path.startsWith('docs/hooks-reference/'))) {
      assert.ok(read(`studio/${file}`).includes('[DSH differences](../dsh-differences.md)'), `${file}: banner target`)
    }
  })

  it('emits the adapted root project scaffold and templates', () => {
    const manifest = JSON.parse(read('studio/runtime-manifest.json')) as { counts: Record<string, number> }
    assert.equal(manifest.counts.projectDocs, 60)
    assert.equal(manifest.counts.scaffoldFiles, 66)

    const scaffoldRoot = join(ROOT, 'studio/scaffold')
    const files = walk(scaffoldRoot)
    assert.equal(files.filter((file) => file.startsWith('docs/')).length, 60)
    for (const file of ['docs/AGENTS.md', 'docs/WORKFLOW-GUIDE.md', 'docs/COLLABORATIVE-DESIGN-PRINCIPLE.md', 'docs/migration-guide-v1.1.md', 'docs/skill-flow-diagrams.md', 'docs/engine-reference/README.md', 'docs/registry/architecture.yaml', 'docs/architecture/tr-registry.yaml', 'design/AGENTS.md', 'design/registry/entities.yaml', 'src/AGENTS.md', 'production/.gdignore', 'production/session-state/.gitkeep', 'src/.gitkeep']) {
      assert.equal(existsSync(join(scaffoldRoot, file)), true, `missing scaffold/${file}`)
    }
    assert.match(readFileSync(join(scaffoldRoot, 'production/.gdignore'), 'utf8'), /Godot skips this folder/u)
    assert.equal(existsSync(join(ROOT, 'studio/.worktreeinclude')), false)
    assert.equal(files.includes('.worktreeinclude'), false)

    for (const file of files) {
      if (!file.endsWith('.md') && !file.endsWith('.yaml')) continue
      const text = readFileSync(join(scaffoldRoot, file), 'utf8')
      assert.equal(/\.claude(?:\/|\b)|CLAUDE\.md/u.test(text), false, `${file}: unresolved Claude path`)
      assert.equal(/\]\(\.\.\/(?:README|UPGRADING|CHANGELOG)\.md/u.test(text), false, `${file}: link escapes initialized project`)
      assert.equal(/^@docs\//mu.test(text), false, `${file}: uses an @ import DSH cannot expand`)
    }

    const workflow = read('studio/scaffold/docs/WORKFLOW-GUIDE.md')
    for (const stale of ['75 slash commands', '15 automated hooks', 'Verify Hooks Are Working', 'hooks are working', '.dsh/settings.json', 'Python 3** (required', 'jq** (optional']) {
      assert.equal(workflow.includes(stale), false, `WORKFLOW-GUIDE still describes upstream runtime: ${stale}`)
    }
    for (const expected of ['Open the Initialized Project', 'Native Studio Guardrails', 'Path-rule advisories', 'Read guard', 'Shell and path safety', 'Generated-runtime protection', 'Commit validation', 'Write, registry and asset advisories', 'Shell advisories', 'Workspace context', 'Lifecycle and checkpoint logs']) {
      assert.ok(workflow.includes(expected), `WORKFLOW-GUIDE missing ${expected}`)
    }
    assert.ok(read('studio/scaffold/docs/migration-guide-v1.1.md').includes('../.dsh/docs/config-resolution.md'))
    assert.match(read('studio/scaffold/design/AGENTS.md'), /the native studio guardrails/u)

    const gitignore = read('studio/gitignore.template')
    for (const stale of ['.dsh/settings.local.json', '.dsh/worktrees/', 'claude --worktree']) assert.equal(gitignore.includes(stale), false, `gitignore.template still contains ${stale}`)
    for (const real of ['project.local.yaml', '.dsh/agent-memory/', 'production/session-state/', 'production/session-logs/', 'AGENTS.local.md']) assert.ok(gitignore.includes(real), `gitignore.template missing ${real}`)

    const gitattributes = read('studio/gitattributes.template')
    for (const stale of ['.dsh/hooks/', '.worktreeinclude', 'DSH reads']) assert.equal(gitattributes.includes(stale), false, `gitattributes.template still claims ${stale}`)
    assert.ok(gitattributes.includes('.dsh/**/*.md text eol=lf'))
  })
})

describe('initialized workspace content execution', () => {
  it('installs project-facing scaffold and runs set-stage after project.yaml is deleted', () => {
    const target = join(temporary.temp('dsh-game-studio-content-'), 'game')
    initializeWorkspace({ target, packageRoot: ROOT })
    for (const file of ['docs/WORKFLOW-GUIDE.md', 'docs/AGENTS.md', 'design/AGENTS.md', 'design/registry/entities.yaml', 'src/AGENTS.md', '.gitignore', '.gitattributes']) {
      assert.equal(existsSync(join(target, file)), true, `initializer did not install ${file}`)
    }
    assert.equal(existsSync(join(target, '.dsh/scaffold')), false)
    assert.equal(existsSync(join(target, '.dsh/gitignore.template')), false)

    const script = join(target, '.dsh/scripts/set-stage.sh')
    const source = readFileSync(script, 'utf8')
    assert.equal(source.includes('update-check.sh'), false)
    assert.match(source, /VERSION="1\.3\.0"/u)

    rmSync(join(target, 'project.yaml'))
    const dryRun = execFileSync('bash', [script, 'Production', '--dry-run'], { cwd: target, encoding: 'utf8' })
    assert.match(dryRun, /project\.yaml\tcreated/u)
    assert.equal(existsSync(join(target, 'project.yaml')), false, 'dry-run wrote project.yaml')

    const output = execFileSync('bash', [script, 'Production'], { cwd: target, encoding: 'utf8' })
    assert.match(output, /project\.yaml\tcreated/u)
    const created = readFileSync(join(target, 'project.yaml'), 'utf8')
    assert.match(created, /^  version: 1\.3\.0$/mu)
    assert.match(created, /^  stage: Production$/mu)
  })

  it('writes a validated setting through config-set in an initialized workspace', () => {
    const target = join(temporary.temp('dsh-game-studio-config-'), 'game')
    initializeWorkspace({ target, packageRoot: ROOT })
    const output = execFileSync('bash', [join(target, '.dsh/scripts/config-set.sh'), 'project.goal', 'hobby'], { cwd: target, encoding: 'utf8' })
    assert.match(output, /enum\tok\t/u)
    assert.match(readFileSync(join(target, 'project.yaml'), 'utf8'), /^  goal: hobby$/mu)
  })
})
