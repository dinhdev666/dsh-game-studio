import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { buildQaAssets } from '../scripts/qa-port.js'
import { resolveQaEnvironment, validateQaAssets } from '../src/qa/index.js'

const REPO = resolve(import.meta.dirname, '..')
const UPSTREAM_TESTS = join(REPO, 'refers', 'Claude-Code-Game-Studios', 'studio-tests')
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

const STALE_PATTERN = /\byaml-helper(?:\.sh)?\b|\b(?:get_effective_yaml_key|resolve_setting|get_yaml_key|is_locally_overridable|validate_enum_value|resolve_config)\b|\b(?:Sonnet|Haiku|Opus)\b|[- ](?:tier|model)\b.*\b(?:Sonnet|Haiku|Opus)\b|\bvia Agent\b|UPGRADING\.md/u

/** Write generated QA outputs plus the packaged skills/agents into a temporary package. */
function generatedPackage(): { root: string; outputs: Map<string, string> } {
  const root = temp('dsh-qa-generated-')
  const outputs = new Map<string, string>()
  for (const output of buildQaAssets()) {
    const content = output.content.toString('utf8')
    outputs.set(output.path, content)
    const path = join(root, 'studio', output.path)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, output.content)
  }
  cpSync(join(REPO, 'studio/skills'), join(root, 'studio/skills'), { recursive: true })
  cpSync(join(REPO, 'studio/agents'), join(root, 'studio/agents'), { recursive: true })
  cpSync(join(REPO, 'studio/awesome'), join(root, 'studio/awesome'), { recursive: true })
  cpSync(join(REPO, 'studio/opengame'), join(root, 'studio/opengame'), { recursive: true })
  return { root, outputs }
}

describe('QA generator runtime vocabulary and validation (BUG-20, BUG-26 start follow-up)', {
  skip: existsSync(UPSTREAM_TESTS) ? false : 'ignored upstream checkout is not present',
}, () => {
  it('generates specs that describe current DSH helpers, session-chosen models and subagent delegation', () => {
    const { root, outputs } = generatedPackage()
    const env = resolveQaEnvironment({ packageRoot: root, scope: 'package' })
    const report = validateQaAssets(env)
    assert.deepEqual(report.issues, [])
    assert.equal(report.valid, true)
    assert.equal(report.counts.skills, 75)
    assert.equal(report.counts.specs, 124)

    const stale: string[] = []
    for (const [path, content] of outputs) {
      const match = STALE_PATTERN.exec(content)
      if (match !== null) stale.push(`${path}: ${match[0]}`)
    }
    assert.deepEqual(stale, [])

    const at = (path: string): string => readFileSync(join(root, 'studio/qa', path), 'utf8')
    const projectSettings = at('specs/skills/utility/project-settings.md')
    assert.match(projectSettings, /node \.dsh\/scripts\/game-studio\.mjs config resolve/u)
    assert.match(projectSettings, /bash \.dsh\/scripts\/config-set\.sh modes\.rigor standard --dry-run/u)
    assert.match(projectSettings, /config-set\.sh --local engine\.name Unity --dry-run/u)
    assert.match(projectSettings, /config-set\.sh --dry-run/u)
    assert.doesNotMatch(projectSettings, /Sonnet|yaml-helper|resolve_setting|validate_enum_value|is_locally_overridable|get_yaml_key/u)

    const perfProfile = at('specs/skills/analysis/perf-profile.md')
    assert.match(perfProfile, /node \.dsh\/scripts\/game-studio\.mjs config get/u)
    assert.match(perfProfile, /one key per call/u)
    assert.match(perfProfile, /the runtime CLI or `project\.yaml` was not found/u)
    assert.doesNotMatch(perfProfile, /yaml-helper|get_effective_yaml_key|sourcing the helper|loads `\.dsh\/hooks/u)

    for (const path of [
      'specs/skills/analysis/scope-check.md',
      'specs/skills/review/review-all-gdds.md',
      'specs/skills/review/architecture-review.md',
      'specs/skills/sprint/patch-notes.md',
      'specs/skills/sprint/sprint-status.md',
      'specs/skills/sprint/write-changelog.md',
      'specs/skills/utility/bug-triage.md',
    ]) {
      const text = at(path)
      assert.doesNotMatch(text, /\b(?:Sonnet|Haiku|Opus)\b|runs on the \w+ model/u, path)
      assert.doesNotMatch(text, /\ban? (?:Sonnet|Haiku|Opus)-tier\b/u, path)
    }
    assert.match(at('specs/skills/analysis/scope-check.md'), /`\/scope-check` is a read-only skill that compares/u)
    assert.match(at('specs/skills/review/architecture-review.md'), /`\/architecture-review` is a skill that checks/u)
    assert.match(at('specs/skills/utility/bug-triage.md'), /"May I write" ask\. Modes:/u)

    for (const path of [
      'specs/skills/pipeline/create-epics.md',
      'specs/skills/analysis/tech-debt.md',
    ]) {
      assert.match(at(path), /node \.dsh\/scripts\/game-studio\.mjs config resolve/u, path)
    }

    for (const path of [
      'specs/skills/team/team-live-ops.md',
      'specs/skills/team/team-release.md',
      'specs/skills/team/team-qa.md',
      'specs/skills/team/team-combat.md',
    ]) {
      const text = at(path)
      assert.match(text, /via `subagent`/u, path)
      assert.doesNotMatch(text, /via Agent/u, path)
    }

    const start = at('specs/skills/utility/start.md')
    assert.match(start, /future updates use `init --refresh`/u)
    assert.match(start, /future updates use `init --refresh` after the rename/u)
    assert.doesNotMatch(start, /UPGRADING\.md/u)
    for (const [path, content] of outputs) assert.equal(/UPGRADING\.md/u.test(content), false, path)

    const attribution = at('ATTRIBUTION.md')
    assert.match(attribution, /Claude Code Game Studios v1\.3\.0/u)
    assert.match(attribution, /Copyright \(c\) 2026 Donchitos/u)
    assert.match(attribution, /THE SOFTWARE IS PROVIDED "AS IS"/u)
  })

  it('validator rejects docs containing stale helper, model-tier or bare Agent delegation tokens', {
    skip: existsSync(UPSTREAM_TESTS) ? false : 'ignored upstream checkout is not present',
  }, () => {
    const { root } = generatedPackage()
    const bad = temp('dsh-qa-stale-tokens-')
    cpSync(join(root, 'studio'), join(bad, 'studio'), { recursive: true })
    const specPath = join(bad, 'studio/qa/specs/skills/gate/gate-check.md')
    writeFileSync(specPath, `${readFileSync(specPath, 'utf8')}\nLegacy: sources \`yaml-helper.sh\`, expects Sonnet-tier, delegates via Agent to \`get_effective_yaml_key\`.\n`)
    const report = validateQaAssets(resolveQaEnvironment({ packageRoot: bad, scope: 'package' }))
    assert.equal(report.valid, false)
    const messages = report.issues.filter((issue) => issue.code === 'stale-token').map((issue) => issue.message)
    assert.ok(messages.some((message) => /removed YAML helper/u.test(message)), messages.join('\n'))
    assert.ok(messages.some((message) => /upstream model tier/u.test(message)), messages.join('\n'))
    assert.ok(messages.some((message) => /bare Agent delegation/u.test(message)), messages.join('\n'))
  })
})
