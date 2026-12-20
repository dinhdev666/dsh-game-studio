import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { buildQaAssets } from '../scripts/qa-port.js'
import {
  loadQaCatalog, QA_AGENT_CATEGORIES, QA_EXPECTED, QA_SKILL_CATEGORIES, readRubricSection, resolveQaEnvironment, validateQaAssets,
} from '../src/qa/index.js'

const REPO = resolve(import.meta.dirname, '..')
const UPSTREAM_TESTS = join(REPO, 'refers', 'Claude-Code-Game-Studios', 'studio-tests')
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

describe('native QA assets', () => {
  it('adapts the complete upstream catalog into deterministic packaged assets', {
    skip: existsSync(UPSTREAM_TESTS) ? false : 'ignored upstream checkout is not present',
  }, () => {
    const first = buildQaAssets()
    const second = buildQaAssets()
    assert.equal(first.length, 130)
    assert.equal(first.filter((item) => item.kind === 'qa-spec').length, 124)
    assert.equal(first.filter((item) => item.kind === 'qa-template').length, 2)
    assert.deepEqual(first.map((item) => [item.path, item.content.toString('utf8')]), second.map((item) => [item.path, item.content.toString('utf8')]))
    assert.ok(first.some((item) => item.path === 'qa/ATTRIBUTION.md'))
    assert.equal(first.some((item) => item.path.endsWith('catalog.yaml')), false)
  })

  it('ships 75 canonical specs, 49 role-card specs, 3 aliases and 57 rubric metrics', () => {
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    const catalog = loadQaCatalog(env.assetsDir)
    assert.equal(catalog.skills.length, 75)
    assert.equal(catalog.agents.length, 49)
    assert.deepEqual(catalog.aliases, [
      { name: 'changelog', target: 'write-changelog' },
      { name: 'help', target: 'next-step' },
      { name: 'settings', target: 'project-settings' },
    ])
    assert.equal(env.assetsDir, join(REPO, 'studio', 'qa'))
    const report = validateQaAssets(env)
    assert.deepEqual(report.issues, [])
    assert.equal(report.valid, true)
    assert.deepEqual(report.counts, { skills: 75, agents: 49, specs: 124, templates: 2, rubricMetrics: 57 })
    assert.equal(QA_EXPECTED.skillCases + QA_EXPECTED.agentCases, 798)
  })

  it('extracts every skill and role-card rubric section with DSH-native metrics', () => {
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    for (const category of QA_SKILL_CATEGORIES) {
      const section = readRubricSection(env.assetsDir, category, 'skill')
      assert.match(section.section, new RegExp(`^### \`${category}\``, 'mu'))
    }
    for (const category of QA_AGENT_CATEGORIES) {
      const section = readRubricSection(env.assetsDir, category, 'agent')
      assert.match(section.section, new RegExp(`^### \`${category}\``, 'mu'))
    }
    const rubric = readFileSync(join(env.assetsDir, 'quality-rubric.md'), 'utf8')
    assert.match(rubric, /\*\*R1 — Read-only enforcement\*\*.*judge the written instructions rather than a tool grant/u)
    assert.match(rubric, /\*\*AN1 — Read-only scan\*\*.*DSH `write`, `edit`, `apply_patch`/u)
    assert.match(rubric, /\*\*T2 — Parallel where independent\*\*.*DSH `subagent` calls or workflow `agent\(\)`/u)
    assert.match(rubric, /\*\*U1 — Passes native static review\*\*/u)
    assert.match(rubric, /\*\*O3 — Operational artifacts, not implementation\*\*/u)
    assert.doesNotMatch(rubric, /model:\s|tools:\s*Read|allowed-tools|\.claude\//iu)
  })

  it('replaces removed Claude-only static assertions and runtime terminology', () => {
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    const skillSpec = readFileSync(join(env.assetsDir, 'specs/skills/gate/gate-check.md'), 'utf8')
    assert.match(skillSpec, /DSH runtime adaptation/u)
    assert.match(skillSpec, /Frontmatter has required `name` and `description`/u)
    assert.match(skillSpec, /### Case 1: Happy Path — All Concept artifacts present/u)
    assert.match(skillSpec, /`ask_user_question`/u)
    assert.doesNotMatch(skillSpec, /argument-hint|allowed-tools|\.claude\//u)
    const agentSpec = readFileSync(join(env.assetsDir, 'specs/agents/directors/creative-director.md'), 'utf8')
    assert.match(agentSpec, /DSH runtime adaptation/u)
    assert.match(agentSpec, /Frontmatter contains only non-empty `name` and `description`/u)
    assert.match(agentSpec, /### Case 1: In-domain request/u)
    assert.doesNotMatch(agentSpec, /Model tier|disallowedTools|\.claude\//u)
    for (const name of ['skill-test', 'skill-improve']) {
      const spec = readFileSync(join(env.assetsDir, 'specs/skills/utility', `${name}.md`), 'utf8')
      assert.match(spec, /qa static/u)
      assert.doesNotMatch(spec, /studio-tests|\.claude\/|Agent calls/u)
      if (name === 'skill-test') assert.match(spec, /qa record/u)
    }
    const skillTemplate = readFileSync(join(env.assetsDir, 'templates/skill-test-spec.md'), 'utf8')
    const agentTemplate = readFileSync(join(env.assetsDir, 'templates/agent-test-spec.md'), 'utf8')
    assert.match(skillTemplate, /DSH runtime adaptation/u)
    assert.match(agentTemplate, /DSH runtime adaptation/u)
    assert.doesNotMatch(skillTemplate + agentTemplate, /allowed-tools|Model tier|\.claude\//u)
  })

  it('retains explicit upstream MIT attribution', () => {
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    const attribution = readFileSync(join(env.assetsDir, 'ATTRIBUTION.md'), 'utf8')
    assert.match(attribution, /Claude Code Game Studios v1\.3\.0/u)
    assert.match(attribution, /Copyright \(c\) 2026 Donchitos/u)
    assert.match(attribution, /Permission is hereby granted, free of charge/u)
    assert.match(attribution, /THE SOFTWARE IS PROVIDED "AS IS"/u)
  })

  it('validator catches stale tokens, missing attribution and missing specs', () => {
    const root = temp('dsh-qa-invalid-assets-')
    const env = resolveQaEnvironment({ packageRoot: REPO, scope: 'package' })
    cpSync(join(REPO, 'studio'), join(root, 'studio'), { recursive: true })
    const badSpec = join(root, 'studio/qa/specs/skills/gate/gate-check.md')
    writeFileSync(badSpec, `${readFileSync(badSpec, 'utf8')}\nLegacy path: .claude/skills/gate-check/SKILL.md\n`)
    rmSync(join(root, 'studio/qa/ATTRIBUTION.md'))
    rmSync(join(root, 'studio/qa/specs/agents/directors/producer.md'))
    const report = validateQaAssets(resolveQaEnvironment({ packageRoot: root, scope: 'package' }))
    assert.equal(report.valid, false)
    assert.ok(report.issues.some((issue) => issue.code === 'stale-token' && issue.path.endsWith('gate-check.md')))
    assert.ok(report.issues.some((issue) => issue.code === 'attribution'))
    assert.ok(report.issues.some((issue) => issue.code === 'spec-missing' && issue.message.includes('producer')))
  })
})
