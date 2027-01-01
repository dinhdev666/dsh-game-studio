import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import {
  explainSetting,
  loadStudioConfig,
  renderResolvedConfig,
  resolveSetting,
  unknownConfigKeys,
  validateStudioConfig,
} from '../src/config/studio-config.js'
import { parseSkillDocument } from '../src/skills/frontmatter.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function project(files: Record<string, string>): string {
  const dir = temporary.temp('dsh-game-studio-parity-')
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return dir
}

function skill(lines: string[]): string {
  return ['---', ...lines, '---', '', '# Body', ''].join('\n')
}

describe('project.goal config parity', () => {
  it('resolves, validates, explains and renders project.goal', () => {
    const dir = project({ 'project.yaml': 'project:\n  goal: jam\n' })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveSetting(config, 'project.goal'), { value: 'jam', source: 'project.yaml' })
    assert.equal(validateStudioConfig(config).valid, true)
    const explained = explainSetting(config, 'project.goal')
    assert.equal(explained.value, 'jam')
    assert.equal(explained.source, 'project.yaml')
    assert.equal(explained.candidates.find((entry) => entry.winner)?.source, 'project.yaml')
    assert.deepEqual(unknownConfigKeys(['project.goal', 'goal']), [])
    assert.equal(renderResolvedConfig(config, { keys: ['project.goal'] }), 'project.goal: jam (project.yaml)\n')
    assert.equal(renderResolvedConfig(config, { keys: ['goal'] }), 'project.goal: jam (project.yaml)\n')
    assert.match(renderResolvedConfig(config), /^project\.goal: jam \(project\.yaml\)$/mu)
  })

  it('reports invalid project.goal values through validation and notes', () => {
    const dir = project({ 'project.yaml': 'project:\n  goal: fame\n' })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveSetting(config, 'project.goal'), { value: '', source: 'unset' })
    assert.match(config.notes.join('; '), /project\.goal: 'fame' is not a valid value/u)
    const report = validateStudioConfig(config)
    assert.equal(report.valid, false)
    const diagnostic = report.diagnostics.find((entry) => entry.path === 'project.goal')
    assert.ok(diagnostic !== undefined)
    assert.equal(diagnostic.code, 'invalid-enum')
    assert.equal(diagnostic.line, 2)
  })

  it('serves project.goal through the CLI resolve command', () => {
    const dir = project({ 'project.yaml': 'project:\n  goal: sell\n' })
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'config', 'resolve', '--root', dir, '--keys', 'project.goal'], {
      encoding: 'utf8',
      cwd: join(import.meta.dirname, '..'),
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, 'project.goal: sell (project.yaml)\n')
  })
})

describe('frontmatter block scalars', () => {
  it('parses folded descriptions with paragraph breaks and following fields', () => {
    const parsed = parseSkillDocument(skill([
      'name: folded',
      'description: >',
      '  First line',
      '  second line.',
      '',
      '  Next paragraph.',
      'whenToUse: after the block',
      'user-invocable: false',
    ]))
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return
    assert.equal(parsed.frontmatter.description, 'First line second line.\nNext paragraph.\n')
    assert.equal(parsed.frontmatter.whenToUse, 'after the block')
    assert.equal(parsed.frontmatter.userInvocable, false)
  })

  it('honors strip, clip and keep chomping', () => {
    const strip = parseSkillDocument(skill(['name: strip', 'description: >-', '  One', '  two']))
    assert.equal(strip.ok, true)
    if (strip.ok) assert.equal(strip.frontmatter.description, 'One two')
    const literal = parseSkillDocument(skill(['name: literal', 'description: |', '  Line one', '  Line two']))
    assert.equal(literal.ok, true)
    if (literal.ok) assert.equal(literal.frontmatter.description, 'Line one\nLine two\n')
    const literalStrip = parseSkillDocument(skill(['name: literal-strip', 'description: |-', '  Line one', '  Line two']))
    assert.equal(literalStrip.ok, true)
    if (literalStrip.ok) assert.equal(literalStrip.frontmatter.description, 'Line one\nLine two')
    const keep = parseSkillDocument(skill(['name: keep', 'description: |+', '  Line one', '', '']))
    assert.equal(keep.ok, true)
    if (keep.ok) assert.equal(keep.frontmatter.description, 'Line one\n\n\n')
  })

  it('stops at the next top-level key and still ignores unknown fields', () => {
    const parsed = parseSkillDocument(skill([
      'name: stop',
      'description: >-',
      '  Kept text',
      'metadata:',
      '  nested: ignored',
      'whenToUse: kept field',
    ]))
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return
    assert.equal(parsed.frontmatter.description, 'Kept text')
    assert.equal(parsed.frontmatter.whenToUse, 'kept field')
  })

  it('preserves quoted multiline scalar behavior', () => {
    const parsed = parseSkillDocument(skill(['name: quoted', 'description: "first', '  second"']))
    assert.equal(parsed.ok, true)
    if (parsed.ok) assert.equal(parsed.frontmatter.description, 'first second')
  })
})
