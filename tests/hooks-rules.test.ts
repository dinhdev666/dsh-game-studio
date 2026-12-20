import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  compileRuleGlobDetailed,
  expandBraces,
  formatRuleAdvisory,
  matchStudioRules,
  RULE_BRACE_EXPANSION_LIMIT,
} from '../src/hooks/index.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

describe('IMP-10 bounded brace expansion', () => {
  it('expands within the cap and rejects oversized cartesian patterns quickly', () => {
    assert.equal(RULE_BRACE_EXPANSION_LIMIT, 256)
    assert.deepEqual(expandBraces('src/{a,b}.ts'), ['src/a.ts', 'src/b.ts'])
    assert.equal(expandBraces('{a,b}'.repeat(8)).length, 256)

    const started = Date.now()
    assert.throws(() => expandBraces('{a,b}'.repeat(30)), /exceeds 256 alternatives/u)
    assert.throws(() => expandBraces('src/{a,b}{c,d}', 3), /exceeds 3 alternatives/u)
    assert.throws(() => expandBraces('{{a,b}}', 1), /exceeds 1 alternatives/u)
    assert.throws(() => expandBraces(`${'{'.repeat(40)}a${'}'.repeat(40)}`), /nesting exceeds/u)
    assert.ok(Date.now() - started < 500, 'oversized patterns must be rejected without exponential work')
  })

  it('reports a diagnostic and skips only the oversized pattern in matching and advisories', () => {
    const huge = `assets/{a,b}`.repeat(30) + '/**'
    const compiled = compileRuleGlobDetailed(huge)
    assert.match(compiled.diagnostic ?? '', /exceeds 256 alternatives/u)
    assert.equal(compiled.matcher.test('assets/a/file.json'), false)

    const root = temporary.temp('dsh-game-studio-rules-')
    mkdirSync(join(root, '.dsh/rules'), { recursive: true })
    writeFileSync(join(root, '.dsh/rules/mixed.md'), [
      '---',
      'paths:',
      `  - "${huge}"`,
      '  - "src/**/*.ts"',
      '---',
      '',
      'Mixed rule body.',
      '',
    ].join('\n'), 'utf8')
    const workspace = { root, realRoot: root }
    const started = Date.now()
    const matches = matchStudioRules(workspace, ['src/a.ts'])
    assert.ok(Date.now() - started < 500)
    assert.equal(matches.length, 1)
    assert.match(matches[0]?.rule.diagnostics?.[0] ?? '', /exceeds 256 alternatives/u)
    assert.deepEqual(matches[0]?.files, ['src/a.ts'])
    const advisory = formatRuleAdvisory(matches)
    assert.match(advisory, /\[!\] Rule glob brace expansion exceeds 256 alternatives/u)
    assert.match(advisory, /Mixed rule body\./u)
  })
})
