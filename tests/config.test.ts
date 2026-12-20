import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import {
  LOCALLY_OVERRIDABLE,
  STUDIO_ENUMS,
  loadStudioConfig,
  renderResolvedConfig,
  resolveSetting,
} from '../src/config/studio-config.js'
import { parseYaml, scalarAt, arrayAt, childKeysAt } from '../src/config/yaml.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function project(files: Record<string, string>): string {
  const dir = temporary.temp('dsh-game-studio-config-')
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return dir
}

describe('YAML subset reader', () => {
  it('reads nested maps, arrays, comments and quoted scalars', () => {
    const parsed = parseYaml([
      '# project config',
      'schema_version: 1',
      'modes:',
      '  rigor: full # strongest tier',
      '  automation_always_ask:',
      '    - scope_changes',
      '    - "schema_changes"',
      'engine:',
      '  name: "Godot"',
      "  language: 'GDScript'",
      'platform:',
      '  targets: [PC, Web, Console]',
      'commands:',
      '  test: npm test # trailing comment',
    ].join('\n'))
    assert.equal(scalarAt(parsed.data, 'schema_version'), '1')
    assert.equal(scalarAt(parsed.data, 'modes.rigor'), 'full')
    assert.deepEqual(arrayAt(parsed.data, 'modes.automation_always_ask'), ['scope_changes', 'schema_changes'])
    assert.equal(scalarAt(parsed.data, 'engine.name'), 'Godot')
    assert.equal(scalarAt(parsed.data, 'engine.language'), 'GDScript')
    assert.deepEqual(arrayAt(parsed.data, 'platform.targets'), ['PC', 'Web', 'Console'])
    assert.equal(scalarAt(parsed.data, 'commands.test'), 'npm test')
    assert.deepEqual(childKeysAt(parsed.data, 'modes'), ['rigor', 'automation_always_ask'])
    assert.deepEqual(parsed.notes, [])
  })

  it('merges repeated mapping blocks and uses the last duplicate leaf', () => {
    const parsed = parseYaml('modes:\n  rigor: standard\nmodes:\n  automation: guided\n  rigor: full\n')
    assert.equal(scalarAt(parsed.data, 'modes.automation'), 'guided')
    assert.equal(scalarAt(parsed.data, 'modes.rigor'), 'full')
  })

  it('handles BOM and CRLF and reports tab indentation', () => {
    const parsed = parseYaml('\uFEFFproject:\r\n  stage: Production\r\nbad:\r\n\tvalue: nope\r\n')
    assert.equal(scalarAt(parsed.data, 'project.stage'), 'Production')
    assert.ok(parsed.notes.some((note) => note.includes('tab indentation on line 4')))
  })
})

describe('studio configuration resolution', () => {
  it('uses minimal rigor and documented defaults when project.yaml is absent', () => {
    const dir = project({})
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveSetting(config, 'modes.rigor'), { value: 'minimal', source: 'default' })
    assert.deepEqual(resolveSetting(config, 'modes.automation'), { value: 'collaborative', source: 'default' })
    assert.deepEqual(resolveSetting(config, 'modes.review_mode'), { value: 'solo', source: 'rigor:minimal' })
    assert.deepEqual(resolveSetting(config, 'modes.workflow'), { value: 'minimal', source: 'rigor:minimal' })
    assert.deepEqual(resolveSetting(config, 'docs.density'), { value: 'terse', source: 'rigor:minimal' })
    assert.deepEqual(resolveSetting(config, 'qa.level'), { value: 'minimal', source: 'rigor:minimal' })
    assert.deepEqual(resolveSetting(config, 'modes.story_granularity'), { value: 'coarse', source: 'rigor:minimal' })
    assert.deepEqual(resolveSetting(config, 'team.size'), { value: 'individual', source: 'rigor:minimal' })
    assert.deepEqual(resolveSetting(config, 'performance.enforce'), { value: 'warn', source: 'default' })
    assert.deepEqual(resolveSetting(config, 'project.stage'), { value: '', source: 'unset' })
    assert.ok(config.notes.some((note) => note.includes('project.yaml absent')))
  })

  it('lets explicit values and local overrides win over rigor expansion', () => {
    const dir = project({
      'project.yaml': [
        'modes:',
        '  rigor: full',
        '  automation: guided',
        'docs:',
        '  density: terse',
        'project:',
        '  stage: Production',
      ].join('\n'),
      'project.local.yaml': [
        'modes:',
        '  review_mode: solo',
        '  rigor: minimal',
        'team:',
        '  size: small',
      ].join('\n'),
    })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveSetting(config, 'modes.rigor'), { value: 'full', source: 'project.yaml' })
    assert.deepEqual(resolveSetting(config, 'modes.automation'), { value: 'guided', source: 'project.yaml' })
    assert.deepEqual(resolveSetting(config, 'modes.review_mode'), { value: 'solo', source: 'project.local.yaml' })
    assert.deepEqual(resolveSetting(config, 'team.size'), { value: 'small', source: 'project.local.yaml' })
    assert.deepEqual(resolveSetting(config, 'docs.density'), { value: 'terse', source: 'project.yaml' })
    assert.deepEqual(resolveSetting(config, 'qa.level'), { value: 'full', source: 'rigor:full' })
    assert.deepEqual(resolveSetting(config, 'modes.story_granularity'), { value: 'fine', source: 'rigor:full' })
    assert.ok(config.notes.some((note) => note.includes('modes.rigor')))
  })

  it('skips invalid enum values and continues down the chain', () => {
    const dir = project({
      'project.yaml': [
        'modes:',
        '  rigor: extreme',
        '  automation: automatic',
        'qa:',
        '  level: enormous',
      ].join('\n'),
    })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveSetting(config, 'modes.rigor'), { value: 'minimal', source: 'default' })
    assert.deepEqual(resolveSetting(config, 'modes.automation'), { value: 'collaborative', source: 'default' })
    assert.deepEqual(resolveSetting(config, 'qa.level'), { value: 'minimal', source: 'rigor:minimal' })
  })

  it('names rejected enum values in notes while falling through to defaults', () => {
    const dir = project({
      'project.yaml': [
        'modes:',
        '  rigor: extreme',
        '  automation: automatic',
        'testing:',
        '  strict:',
        '    logic: maybe',
        'updates:',
        '  check: sometimes',
      ].join('\n'),
    })
    const config = loadStudioConfig(dir)
    const notes = config.notes.join('; ')
    assert.match(notes, /modes\.rigor: 'extreme' is not a valid value \(expected: minimal\|standard\|full\)/u)
    assert.match(notes, /modes\.automation: 'automatic' is not a valid value \(expected: collaborative\|guided\|autonomous\)/u)
    assert.match(notes, /testing\.strict\.logic: 'maybe' is not a valid value \(expected: true\|false\)/u)
    assert.match(notes, /updates\.check: 'sometimes' is not a valid value \(expected: true\|false\)/u)
    assert.deepEqual(resolveSetting(config, 'modes.rigor'), { value: 'minimal', source: 'default' })
    const output = renderResolvedConfig(config)
    assert.match(output, /^notes: .*modes\.rigor: 'extreme'.*updates\.check: 'sometimes'/mu)
    assert.doesNotMatch(output, /^updates\.check:/mu)
  })

  it('reports invalid boolean shorthand and local enum values', () => {
    const shorthand = project({ 'project.yaml': 'testing:\n  strict: perhaps\n' })
    assert.match(loadStudioConfig(shorthand).notes.join('; '), /testing\.strict: 'perhaps' is not a valid value \(expected: true\|false\)/u)

    const dir = project({
      'project.yaml': 'modes:\n  automation: guided\n',
      'project.local.yaml': 'modes:\n  rigor: extreme\n  review_mode: nonsense\n  automation: robotic\n',
    })
    const config = loadStudioConfig(dir)
    const notes = config.notes.join('; ')
    assert.match(notes, /local: modes\.review_mode: 'nonsense' is not a valid value \(expected: full\|lean\|solo\)/u)
    assert.match(notes, /local: modes\.rigor: 'extreme' is not a valid value/u)
    assert.match(notes, /local: modes\.automation: 'robotic' is not a valid value/u)
    assert.match(notes, /local: not locally overridable, ignored — modes\.rigor/u)
    assert.deepEqual(resolveSetting(config, 'modes.automation'), { value: 'guided', source: 'project.yaml' })
    assert.deepEqual(resolveSetting(config, 'modes.review_mode'), { value: 'solo', source: 'rigor:minimal' })
  })

  it('names duplicate merged blocks and duplicate leaves with line numbers', () => {
    const dir = project({
      'project.yaml': [
        'modes:',
        '  rigor: full',
        'modes:',
        '  automation: guided',
        '  rigor: extreme',
      ].join('\n'),
    })
    const config = loadStudioConfig(dir)
    const notes = config.notes.join('; ')
    assert.match(notes, /duplicate key `modes` \(lines 1, 3\): read here as one merged block/u)
    assert.match(notes, /duplicate key `modes\.rigor` \(lines 2, 5\): only the last one is used/u)
    assert.match(notes, /modes\.rigor: 'extreme' is not a valid value/u)
    assert.deepEqual(resolveSetting(config, 'modes.automation'), { value: 'guided', source: 'project.yaml' })
    assert.match(renderResolvedConfig(config, { keys: ['rigor', 'automation'] }), /notes: duplicate key `modes`/u)
  })

  it('ignores an orphan local file instead of applying overrides without a base', () => {
    const dir = project({
      'project.local.yaml': [
        'modes:',
        '  automation: guided',
        '  review_mode: solo',
        '  automation_always_ask: [file_deletions]',
      ].join('\n'),
    })
    const config = loadStudioConfig(dir)
    assert.match(config.notes.join('; '), /project\.local\.yaml has no project\.yaml base — local overrides ignored/u)
    assert.deepEqual(resolveSetting(config, 'modes.automation'), { value: 'collaborative', source: 'default' })
    assert.deepEqual(resolveSetting(config, 'modes.review_mode'), { value: 'solo', source: 'rigor:minimal' })
    const output = renderResolvedConfig(config)
    assert.match(output, /^automation: collaborative \(default\)$/mu)
    assert.match(output, /^review_mode: solo \(rigor:minimal\)$/mu)
    assert.match(output, /^automation_always_ask: scope_changes, file_deletions, schema_changes \(default\)$/mu)
    assert.doesNotMatch(output, /project\.local\.yaml\)/u)
  })

  it('accepts documented dotted setting paths as --keys aliases', () => {
    const dir = project({ 'project.yaml': 'modes:\n  rigor: standard\n' })
    const output = renderResolvedConfig(loadStudioConfig(dir), { keys: ['modes.rigor', 'modes.automation', 'modes.review_mode'] })
    assert.match(output, /^rigor: standard \(project\.yaml\)$/mu)
    assert.match(output, /^automation: collaborative \(default\)$/mu)
    assert.match(output, /^review_mode: lean \(rigor:standard\)$/mu)
  })

  it('exports the enum and local override tables for native guardrail reuse', () => {
    assert.equal(Object.keys(STUDIO_ENUMS).length, 26)
    assert.equal(LOCALLY_OVERRIDABLE.size, 15)
    assert.deepEqual(STUDIO_ENUMS['updates.check'], ['true', 'false'])
    assert.deepEqual(STUDIO_ENUMS['features.read_guard'], ['on', 'off', 'true', 'false'])
    assert.deepEqual(STUDIO_ENUMS['project.goal'], ['jam', 'learn', 'hobby', 'portfolio', 'sell', 'early_access', 'publisher', 'mobile', 'other'])
    assert.equal(LOCALLY_OVERRIDABLE.has('updates.check'), true)
    assert.equal(LOCALLY_OVERRIDABLE.has('features.read_guard_kb'), true)
    assert.equal(LOCALLY_OVERRIDABLE.has('modes.rigor'), false)
  })

  it('reads legacy mirrors below YAML and above rigor expansion', () => {
    const dir = project({
      'production/review-mode.txt': 'lean\n',
      'production/stage.txt': 'Systems Design\n',
      'project.yaml': 'modes:\n  automation: collaborative\n',
    })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveSetting(config, 'modes.review_mode'), { value: 'lean', source: 'production/review-mode.txt' })
    assert.deepEqual(resolveSetting(config, 'project.stage'), { value: 'Systems Design', source: 'production/stage.txt' })
  })

  it('renders a complete, branded resolved block with requested derived values', () => {
    const dir = project({
      'project.yaml': [
        'engine:',
        '  name: Godot',
        '  version: "4.7"',
        '  language: GDScript',
        'testing:',
        '  strict:',
        '    logic: true',
        '    integration: false',
        'modes:',
        '  rigor: standard',
        'workflow_overrides:',
        '  system_overrides:',
        '    combat: full',
      ].join('\n'),
    })
    const output = renderResolvedConfig(loadStudioConfig(dir), {
      keys: ['automation', 'workflow', 'gate_level', 'engine_values', 'review_gate', 'system_overrides', 'perf_budgets'],
    })
    assert.match(output, /^=== DSH Game Studio Config/m)
    assert.match(output, /automation: collaborative \(default\)/u)
    assert.match(output, /workflow: standard \(rigor:standard\)/u)
    assert.match(output, /gate_level: logic=blocking\(project\.yaml\) integration=advisory\(project\.yaml\)/u)
    assert.match(output, /engine_values: name=Godot\(project\.yaml\) version=4\.7\(project\.yaml\) language=GDScript\(project\.yaml\)/u)
    assert.match(output, /review_gate: skill-gates=skip phase-gates=run/u)
    assert.match(output, /system_overrides: combat=full/u)
    assert.match(output, /perf_budgets: target_framerate=unset frame_budget_ms=unset draw_call_limit=unset memory_ceiling_mb=unset/u)
    assert.match(output, /=== end ===/u)
    assert.doesNotMatch(output, /\bCCGS\b|upstream reference port/iu)
  })

  it('prints only requested lines for a small request', () => {
    const dir = project({ 'project.yaml': 'modes:\n  automation: guided\n' })
    const output = renderResolvedConfig(loadStudioConfig(dir), { keys: ['automation'] })
    assert.equal(output, 'automation: guided (project.yaml)\n')
  })

  it('serves config through the built Node CLI', () => {
    const dir = project({ 'project.yaml': 'modes:\n  rigor: standard\n' })
    const result = spawnSync(process.execPath, ['dist/cli.js', 'config', 'resolve', '--root', dir, '--keys', 'rigor,automation,qa.level'], {
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /rigor: standard \(project\.yaml\)/u)
    assert.match(result.stdout, /automation: collaborative \(default\)/u)
    assert.match(result.stdout, /qa\.level: standard \(rigor:standard\)/u)
  })
})
