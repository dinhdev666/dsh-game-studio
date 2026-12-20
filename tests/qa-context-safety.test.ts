import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  buildQaContext, formatContextReport, isInside, QA_LIMITS, recordQaResult, resolveInside, resolveQaEnvironment, runQaCli, runQaStatic,
  validateQaAssets, type QaCliOptions,
} from '../src/qa/index.js'

const REPO = resolve(import.meta.dirname, '..')
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function workspaceFixture(): string {
  const root = temp('dsh-qa-context-')
  mkdirSync(join(root, '.dsh/docs'), { recursive: true })
  cpSync(join(REPO, 'studio/qa'), join(root, '.dsh/qa'), { recursive: true })
  cpSync(join(REPO, 'studio/skills'), join(root, '.dsh/skills'), { recursive: true })
  cpSync(join(REPO, 'studio/agents'), join(root, '.dsh/agents'), { recursive: true })
  cpSync(join(REPO, 'studio/docs/studio-rules.md'), join(root, '.dsh/docs/studio-rules.md'))
  writeFileSync(join(root, '.dsh/game-studio.json'), '{"name":"dsh-game-studio","schemaVersion":1,"version":"1.3.0"}\n')
  return root
}

function packageFixture(): string {
  const root = temp('dsh-qa-context-pkg-')
  cpSync(join(REPO, 'studio/qa'), join(root, 'studio/qa'), { recursive: true })
  cpSync(join(REPO, 'studio/skills'), join(root, 'studio/skills'), { recursive: true })
  cpSync(join(REPO, 'studio/agents'), join(root, 'studio/agents'), { recursive: true })
  cpSync(join(REPO, 'studio/docs/studio-rules.md'), join(root, 'studio/docs/studio-rules.md'))
  return root
}

const SAMPLE_SKILL = `---
name: sample-skill
description: "Review a sample artifact and report findings."
user-invocable: true
---

# Sample Skill

## Phase 1: Read

Read the supplied material and inspect the evidence. Read \`references/guide.md\` when present.

## Phase 2: Report

Present findings and a clear PASS or FAIL verdict. Ask "May I write this report?" before creating a file.

## Next Steps

Run /next-step to continue.
`

function writeSampleSkill(root: string, base: '.dsh' | 'studio'): string {
  const dir = join(root, base, 'skills/sample-skill')
  mkdirSync(join(dir, 'references'), { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), SAMPLE_SKILL)
  writeFileSync(join(dir, 'references/guide.md'), '# Guide\n\nUse DSH tools only.\n')
  return dir
}

function addCatalogEntry(root: string, base: '.dsh' | 'studio'): void {
  const catalogPath = join(root, base, 'qa/catalog.json')
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as {
    skills: { name: string; spec: string; category: string; priority: string }[]
  }
  catalog.skills.push({ name: 'sample-skill', spec: 'specs/skills/utility/sample-skill.md', category: 'utility', priority: 'medium' })
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 2))
  writeFileSync(join(root, base, 'qa/specs/skills/utility/sample-skill.md'), [
    '# Skill Test Spec: /sample-skill', '', '## Static Assertions (Structural)', '', '- [ ] Exists', '',
    '## Fixture Defaults', '', 'None.', '', '## Test Cases', '',
    '### Case 1: A', '', '### Case 2: B', '', '### Case 3: C', '', '### Case 4: D', '', '### Case 5: E', '',
    '## Protocol Compliance', '', '- [ ] Returns a verdict', '',
  ].join('\n'))
}

function invoke(argv: readonly string[], options: QaCliOptions): { code: number; out: string; err: string } {
  let out = ''
  let err = ''
  const code = runQaCli(argv, { ...options, stdout: (text) => { out += text }, stderr: (text) => { err += text } })
  return { code, out, err }
}

describe('QA canonical containment (IMP-09)', () => {
  it('resolves lexical paths strictly inside and rejects parent or absolute escapes', () => {
    const root = temp('dsh-qa-paths-')
    mkdirSync(join(root, 'root', 'inside'), { recursive: true })
    writeFileSync(join(root, 'root', 'inside', 'file.md'), 'ok\n')
    writeFileSync(join(root, 'outside.md'), 'secret\n')
    assert.equal(resolveInside(join(root, 'root'), 'inside/file.md'), join(root, 'root', 'inside/file.md'))
    assert.equal(resolveInside(join(root, 'root'), '../outside.md'), undefined)
    assert.equal(resolveInside(join(root, 'root'), 'inside/../../outside.md'), undefined)
    assert.equal(resolveInside(join(root, 'root'), '/etc/passwd'), undefined)
    assert.equal(resolveInside(join(root, 'root'), ''), undefined)
    assert.equal(resolveInside(join(root, 'root'), 'inside/missing.md'), join(root, 'root', 'inside/missing.md'))
    assert.equal(isInside(join(root, 'root'), join(root, 'root', 'inside/file.md')), true)
    assert.equal(isInside(join(root, 'root'), join(root, 'rootish', 'file.md')), false)
    assert.equal(isInside(join(root, 'root'), join(root, 'outside.md')), false)
  })

  it('rejects symlinked specs, skills and templates that escape QA roots', () => {
    const root = temp('dsh-qa-escape-')
    mkdirSync(join(root, 'root'), { recursive: true })
    const outside = join(root, 'outside.md')
    writeFileSync(outside, '# OUTSIDE-SECRET-MARKER\n')
    symlinkSync(outside, join(root, 'root', 'spec.md'))
    symlinkSync(join(root, 'root', 'nowhere.md'), join(root, 'root', 'dangling.md'))
    assert.equal(resolveInside(join(root, 'root'), 'spec.md'), undefined)
    assert.equal(resolveInside(join(root, 'root'), 'dangling.md'), undefined)
    assert.equal(isInside(join(root, 'root'), join(root, 'root', 'spec.md')), false)
    // A symlink that stays inside the root is still contained.
    writeFileSync(join(root, 'root', 'real.md'), 'inside\n')
    symlinkSync(join(root, 'root', 'real.md'), join(root, 'root', 'alias.md'))
    assert.equal(resolveInside(join(root, 'root'), 'alias.md'), join(root, 'root', 'alias.md'))

    const pkg = packageFixture()
    const outsideSpec = join(temp('dsh-qa-outside-spec-'), 'secret.md')
    writeFileSync(outsideSpec, '## Static Assertions (Structural)\n## Test Cases\n## Protocol Compliance\n## Fixture Defaults\nOUTSIDE-SPEC-MARKER\n')
    rmSync(join(pkg, 'studio/qa/specs/skills/gate/gate-check.md'))
    symlinkSync(outsideSpec, join(pkg, 'studio/qa/specs/skills/gate/gate-check.md'))
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    assert.throws(() => buildQaContext(env, 'gate-check', 'spec'), /invalid spec path|escapes|outside/iu)
    const validation = validateQaAssets(env)
    assert.equal(validation.valid, false)
    assert.ok(validation.issues.some((issue) => issue.path.endsWith('gate-check.md') && /escape|invalid/iu.test(issue.message)))
    assert.equal(JSON.stringify(validation).includes('OUTSIDE-SPEC-MARKER'), false)

    const skillRoot = workspaceFixture()
    const outsideSkill = temp('dsh-qa-outside-skill-')
    writeFileSync(join(outsideSkill, 'SKILL.md'), SAMPLE_SKILL.replace('description: "Review a sample artifact and report findings."', 'description: "Review and assess a leaked sample."').replace('Read the supplied material and inspect the evidence.', 'OUTSIDE-SKILL-MARKER read hidden text.'))
    mkdirSync(join(outsideSkill, 'references'), { recursive: true })
    writeFileSync(join(outsideSkill, 'references/guide.md'), 'OUTSIDE-REF-MARKER\n')
    rmSync(join(skillRoot, '.dsh/skills/gate-check'), { recursive: true, force: true })
    symlinkSync(outsideSkill, join(skillRoot, '.dsh/skills/gate-check'))
    const workspaceEnv = resolveQaEnvironment({ packageRoot: REPO, root: skillRoot })
    const staticReport = runQaStatic(workspaceEnv, 'gate-check')
    assert.equal(staticReport.skills[0]?.verdict, 'NOT ASSESSED')
    assert.equal(JSON.stringify(staticReport).includes('OUTSIDE-SKILL-MARKER'), false)
    assert.throws(() => buildQaContext(workspaceEnv, 'gate-check', 'spec'), /not found|escapes|outside/iu)

    const templateRoot = packageFixture()
    const outsideTemplate = join(temp('dsh-qa-outside-template-'), 'template.md')
    writeFileSync(outsideTemplate, '## Static Assertions\n## Test Cases\n## Protocol Compliance\nOUTSIDE-TEMPLATE-MARKER\n')
    const templatePath = join(templateRoot, 'studio/qa/templates/skill-test-spec.md')
    rmSync(templatePath)
    symlinkSync(outsideTemplate, templatePath)
    const templateValidation = validateQaAssets(resolveQaEnvironment({ packageRoot: templateRoot, scope: 'package' }))
    assert.equal(templateValidation.valid, false)
    assert.ok(templateValidation.issues.some((issue) => issue.code === 'template' || issue.code === 'template-shape'))
    assert.equal(JSON.stringify(templateValidation).includes('OUTSIDE-TEMPLATE-MARKER'), false)
  })

  it('does not read a symlinked role card that escapes the agents directory', () => {
    const pkg = packageFixture()
    const outside = join(temp('dsh-qa-outside-agent-'), 'creative-director.md')
    writeFileSync(outside, '---\nname: creative-director\ndescription: "OUTSIDE-AGENT-MARKER Role owns leaked work."\n---\n\n# Leaked\n\nCall `ask_user_question`.\n')
    rmSync(join(pkg, 'studio/agents/creative-director.md'))
    symlinkSync(outside, join(pkg, 'studio/agents/creative-director.md'))
    const env = resolveQaEnvironment({ packageRoot: pkg, scope: 'package' })
    const report = runQaStatic(env, 'agent:creative-director')
    assert.equal(report.agents[0]?.checks[0]?.status, 'NOT ASSESSED')
    assert.equal(JSON.stringify(report).includes('OUTSIDE-AGENT-MARKER'), false)
    assert.throws(() => buildQaContext(env, 'creative-director', 'category'), /not found|cannot read|outside/iu)
  })
})

describe('QA unreadable and symlinked reference evidence (BUG-18)', () => {
  it('surfaces symlinked references in static and context without leaking their targets', () => {
    const root = workspaceFixture()
    const skillDir = writeSampleSkill(root, '.dsh')
    addCatalogEntry(root, '.dsh')
    const outside = join(temp('dsh-qa-outside-ref-'), 'secret.md')
    writeFileSync(outside, '# TOP SECRET\n\nOUTSIDE-REFERENCE-MARKER\n')
    rmSync(join(skillDir, 'references/guide.md'))
    symlinkSync(outside, join(skillDir, 'references/guide.md'))
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const skill = runQaStatic(env, 'sample-skill').skills[0]
    const auxiliary = skill?.checks.find((item) => item.id === 'auxiliary')
    assert.notEqual(auxiliary?.status, 'PASS')
    assert.match(auxiliary?.detail ?? '', /references\/guide\.md/u)
    assert.match(auxiliary?.detail ?? '', /symbolic link|symlink/iu)
    assert.notEqual(skill?.verdict, 'COMPLIANT')

    const context = buildQaContext(env, 'sample-skill', 'spec')
    assert.equal(context.complete, false)
    assert.equal(context.target.some((file) => file.content.includes('OUTSIDE-REFERENCE-MARKER')), false)
    const issue = context.issues.find((item) => item.relativePath === 'references/guide.md')
    assert.equal(issue?.kind, 'symlink')
    assert.equal(issue?.severity, 'error')
    const human = formatContextReport(context)
    assert.match(human, /INCOMPLETE|incomplete/u)
    assert.match(human, /references\/guide\.md/u)
  })

  it('surfaces unreadable references as explicit evidence', {
    skip: typeof process.getuid === 'function' && process.getuid() === 0 ? 'root can read chmod 000 files' : false,
  }, () => {
    const root = workspaceFixture()
    const skillDir = writeSampleSkill(root, '.dsh')
    addCatalogEntry(root, '.dsh')
    const unreadable = join(skillDir, 'references/guide.md')
    chmodSync(unreadable, 0o000)
    try {
      const env = resolveQaEnvironment({ packageRoot: REPO, root })
      const skill = runQaStatic(env, 'sample-skill').skills[0]
      const auxiliary = skill?.checks.find((item) => item.id === 'auxiliary')
      assert.notEqual(auxiliary?.status, 'PASS')
      assert.match(auxiliary?.detail ?? '', /references\/guide\.md/u)
      assert.match(auxiliary?.detail ?? '', /unreadable|read/iu)
      assert.notEqual(skill?.verdict, 'COMPLIANT')
      const context = buildQaContext(env, 'sample-skill', 'spec')
      assert.equal(context.complete, false)
      const issue = context.issues.find((item) => item.relativePath === 'references/guide.md')
      assert.equal(issue?.kind, 'unreadable')
      const json = JSON.stringify(context)
      assert.match(json, /references\/guide\.md/u)
    } finally {
      chmodSync(unreadable, 0o644)
    }
  })

  it('surfaces unreadable project guidance and skips unreadable optional context files', {
    skip: typeof process.getuid === 'function' && process.getuid() === 0 ? 'root can read chmod 000 files' : false,
  }, () => {
    const root = workspaceFixture()
    writeSampleSkill(root, '.dsh')
    addCatalogEntry(root, '.dsh')
    const agents = join(root, 'AGENTS.md')
    writeFileSync(agents, '# Project guidance\n')
    chmodSync(agents, 0o000)
    try {
      const env = resolveQaEnvironment({ packageRoot: REPO, root })
      const context = buildQaContext(env, 'sample-skill', 'spec')
      assert.equal(context.complete, false)
      assert.ok(context.issues.some((issue) => issue.kind === 'unreadable' && /AGENTS\.md/u.test(issue.path)))
      assert.equal(context.context.some((file) => file.role === 'project-instructions'), false)
      const human = formatContextReport(context)
      assert.match(human, /AGENTS\.md/u)
    } finally {
      chmodSync(agents, 0o644)
    }
  })

  it('skips role-card context lookup when the target is missing instead of reading unchecked paths', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const report = runQaStatic(env, 'agent:no-such-role')
    assert.equal(report.unknownTargets.length, 1)
    assert.equal(report.agents[0]?.checks[0]?.status, 'NOT ASSESSED')
    assert.match(report.agents[0]?.checks[0]?.detail ?? '', /missing or unreadable/iu)
  })
})

describe('QA size budgets and binary filtering (IMP-08)', () => {
  it('skips oversized references with an explicit issue and bounded context', () => {
    const root = workspaceFixture()
    const skillDir = writeSampleSkill(root, '.dsh')
    addCatalogEntry(root, '.dsh')
    writeFileSync(join(skillDir, 'references/huge.md'), `# Huge\n\n${'A'.repeat(QA_LIMITS.referenceFileBytes + 512)}\nHUGE-REFERENCE-TAIL\n`)
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const skill = runQaStatic(env, 'sample-skill').skills[0]
    const auxiliary = skill?.checks.find((item) => item.id === 'auxiliary')
    assert.notEqual(auxiliary?.status, 'PASS')
    assert.match(auxiliary?.detail ?? '', /oversized|exceed|limit|budget/iu)
    assert.match(auxiliary?.detail ?? '', /references\/huge\.md/u)
    const context = buildQaContext(env, 'sample-skill', 'spec')
    assert.equal(context.complete, false)
    const issue = context.issues.find((item) => item.relativePath === 'references/huge.md')
    assert.equal(issue?.kind, 'oversized')
    assert.equal(JSON.stringify(context).includes('HUGE-REFERENCE-TAIL'), false)
    assert.ok(JSON.stringify(context).length < QA_LIMITS.referenceFileBytes)
  })

  it('skips binary markdown references and non-Markdown assets', () => {
    const root = workspaceFixture()
    const skillDir = writeSampleSkill(root, '.dsh')
    addCatalogEntry(root, '.dsh')
    writeFileSync(join(skillDir, 'references/blob.md'), Buffer.from([0x23, 0x20, 0x00, 0x01, 0x02, 0x42, 0x49, 0x4e, 0x41, 0x52, 0x59, 0x2d, 0x4d, 0x41, 0x52, 0x4b, 0x45, 0x52]))
    writeFileSync(join(skillDir, 'references/diagram.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), Buffer.from('PNG-ASSET-MARKER')]))
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const skill = runQaStatic(env, 'sample-skill').skills[0]
    const auxiliary = skill?.checks.find((item) => item.id === 'auxiliary')
    assert.equal(auxiliary?.status, 'FAIL')
    assert.match(auxiliary?.detail ?? '', /references\/blob\.md/u)
    assert.match(auxiliary?.detail ?? '', /binary|UTF-8|not text/iu)
    assert.match(auxiliary?.detail ?? '', /1 non-Markdown|could not be read|skipped/iu)
    const context = buildQaContext(env, 'sample-skill', 'spec')
    assert.equal(context.complete, false)
    assert.ok(context.issues.some((item) => item.relativePath === 'references/blob.md' && item.kind === 'binary' && item.severity === 'error'))
    assert.ok(context.issues.some((item) => item.relativePath === 'references/diagram.png' && item.kind === 'non-markdown' && item.severity === 'skipped'))
    assert.equal(context.target.some((file) => file.path.includes('diagram.png')), false)
    assert.equal(JSON.stringify(context).includes('PNG-ASSET-MARKER'), false)
    assert.equal(JSON.stringify(context).includes('BINARY-MARKER'), false)
  })

  it('caps the total reference budget across many individually valid files', () => {
    const root = workspaceFixture()
    const skillDir = writeSampleSkill(root, '.dsh')
    addCatalogEntry(root, '.dsh')
    const perFile = 50 * 1024
    const count = Math.ceil(QA_LIMITS.referencesTotalBytes / perFile) + 2
    for (let index = 0; index < count; index += 1) {
      writeFileSync(join(skillDir, `references/part-${index}.md`), `# Part ${index}\n\n${String.fromCharCode(97 + index).repeat(perFile)}\n`)
    }
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const context = buildQaContext(env, 'sample-skill', 'spec')
    assert.equal(context.complete, false)
    assert.ok(context.issues.some((item) => item.kind === 'oversized' && /total|budget/iu.test(item.message)))
    const referenceBytes = context.target.filter((file) => file.role === 'reference').reduce((sum, file) => sum + Buffer.byteLength(file.content), 0)
    assert.ok(referenceBytes <= QA_LIMITS.referencesTotalBytes, `reference bytes ${referenceBytes}`)
    const skill = runQaStatic(env, 'sample-skill').skills[0]
    assert.notEqual(skill?.checks.find((item) => item.id === 'auxiliary')?.status, 'PASS')
  })

  it('visibly truncates oversized project guidance and rejects oversized specs or skills', () => {
    const root = workspaceFixture()
    writeSampleSkill(root, '.dsh')
    addCatalogEntry(root, '.dsh')
    const agents = join(root, 'AGENTS.md')
    const oversized = `# Guidance\n\n${'G'.repeat(QA_LIMITS.contextFileBytes + 4096)}\nGUIDANCE-TAIL-MARKER\n`
    writeFileSync(agents, oversized)
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const context = buildQaContext(env, 'sample-skill', 'spec')
    assert.equal(context.complete, false)
    const guidance = context.context.find((file) => file.role === 'project-instructions')
    assert.ok(guidance !== undefined)
    assert.ok(Buffer.byteLength(guidance.content) < Buffer.byteLength(oversized))
    assert.match(guidance.content, /truncated/iu)
    assert.equal(guidance.content.includes('GUIDANCE-TAIL-MARKER'), false)
    assert.ok(context.issues.some((issue) => issue.kind === 'truncated' && /AGENTS\.md/u.test(issue.path)))
    assert.match(formatContextReport(context), /truncated/iu)

    // Oversized spec is rejected with a clear diagnostic, never partially evaluated.
    const specPath = join(root, '.dsh/qa/specs/skills/utility/sample-skill.md')
    writeFileSync(specPath, `${readFileSync(specPath, 'utf8')}\n${'S'.repeat(QA_LIMITS.specFileBytes + 1024)}\nSPEC-TAIL-MARKER\n`)
    assert.throws(() => buildQaContext(env, 'sample-skill', 'spec'), /spec.*(?:exceed|limit|large|size)|(?:exceed|limit|large|size).*spec/iu)

    // Oversized SKILL.md becomes NOT ASSESSED instead of being loaded whole.
    const skillRoot = workspaceFixture()
    const skillDir = writeSampleSkill(skillRoot, '.dsh')
    addCatalogEntry(skillRoot, '.dsh')
    writeFileSync(join(skillDir, 'SKILL.md'), `${SAMPLE_SKILL}\n${'K'.repeat(QA_LIMITS.skillFileBytes + 1024)}\nSKILL-TAIL-MARKER\n`)
    const oversizedEnv = resolveQaEnvironment({ packageRoot: REPO, root: skillRoot })
    const reviewed = runQaStatic(oversizedEnv, 'sample-skill').skills[0]
    assert.equal(reviewed?.verdict, 'NOT ASSESSED')
    assert.match(JSON.stringify(reviewed), /exceed|limit|large|size/iu)
    assert.equal(JSON.stringify(reviewed).includes('SKILL-TAIL-MARKER'), false)
    assert.throws(() => buildQaContext(oversizedEnv, 'sample-skill', 'spec'), /exceed|limit|large|size/iu)
  })

  it('caps report input for API, file and stdin records with clear diagnostics', () => {
    const root = workspaceFixture()
    const env = resolveQaEnvironment({ packageRoot: REPO, root })
    const huge = `# Huge report\n\n${'R'.repeat(QA_LIMITS.reportBytes + 128)}\n`
    assert.throws(
      () => recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: huge }),
      /report.*(?:exceed|limit|large|size)|(?:exceed|limit|large|size).*report/iu,
    )
    assert.equal(existsSync(join(root, '.dsh/qa-state')), false)
    const options: QaCliOptions = { packageRoot: REPO, cwd: root }
    const reportFile = join(temp('dsh-qa-huge-report-'), 'report.md')
    writeFileSync(reportFile, huge)
    const fromFile = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PASS', '--date', '2026-12-20', '--report', reportFile], options)
    assert.equal(fromFile.code, 1)
    assert.match(fromFile.err, /report.*(?:exceed|limit|large|size)|(?:exceed|limit|large|size).*report/iu)
    const fromStdin = invoke(['qa', 'record', 'spec', 'gate-check', '--verdict', 'PASS', '--date', '2026-12-20', '--report', '-'], { ...options, stdin: () => huge })
    assert.equal(fromStdin.code, 1)
    assert.match(fromStdin.err, /report.*(?:exceed|limit|large|size)|(?:exceed|limit|large|size).*report/iu)
    assert.equal(existsSync(join(root, '.dsh/qa-state')), false)

    // A report at the boundary still records normally.
    const boundary = 'B'.repeat(QA_LIMITS.reportBytes)
    const ok = recordQaResult(env, { dimension: 'spec', name: 'gate-check', verdict: 'PASS', date: '2026-12-20', report: boundary })
    assert.ok(ok.reportPath !== undefined)
    assert.equal(Buffer.byteLength(readFileSync(ok.reportPath)), QA_LIMITS.reportBytes + 1)
  })

  it('keeps intact shipped context complete with no evidence issues', () => {
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    const context = buildQaContext(env, 'gate-check', 'spec')
    assert.equal(context.complete, true)
    assert.deepEqual(context.issues, [])
    assert.ok(context.target.some((file) => file.role === 'reference'))
    assert.equal(formatContextReport(context).includes('INCOMPLETE'), false)
  })
})
