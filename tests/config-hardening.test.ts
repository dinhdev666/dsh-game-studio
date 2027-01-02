import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import {
  configJsonSchema,
  loadStudioConfig,
  renderResolvedConfig,
  resolveSetting,
  validateStudioConfig,
} from '../src/config/studio-config.js'
import { arrayAt, parseYaml } from '../src/config/yaml.js'
import { resolveCodeRoot } from '../src/config/engine.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()
const PACKAGE_ROOT = join(import.meta.dirname, '..')

function project(files: Record<string, string>): string {
  const dir = temporary.temp('dsh-game-studio-config-hardening-')
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return dir
}

function runCli(argv: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...argv], {
    encoding: 'utf8',
    cwd: PACKAGE_ROOT,
  })
}

describe('configuration parsing and validation hardening', () => {
  it('parses same-indent block sequences and validates them as lists', () => {
    const parsed = parseYaml([
      'platform:',
      '  targets:',
      '  - PC',
      '  - Web',
      'modes:',
      '  automation_always_ask:',
      '  - file_deletions',
    ].join('\n'))
    assert.deepEqual(arrayAt(parsed.data, 'platform.targets'), ['PC', 'Web'])
    assert.deepEqual(arrayAt(parsed.data, 'modes.automation_always_ask'), ['file_deletions'])
  })

  it('reports a scalar where a list is expected instead of treating it as unset', () => {
    const dir = project({ 'project.yaml': 'platform:\n  targets:\n' })
    const report = validateStudioConfig(loadStudioConfig(dir))
    assert.equal(report.valid, false)
    assert.equal(report.diagnostics.find((entry) => entry.path === 'platform.targets')?.code, 'wrong-shape')
  })

  it('accepts lowercase engine names consistently across validation and resolution', () => {
    const dir = project({ 'project.yaml': 'engine:\n  name: godot\n', 'src/main.gd': '' })
    const config = loadStudioConfig(dir)
    assert.deepEqual(validateStudioConfig(config).diagnostics, [])
    assert.equal(validateStudioConfig(config).valid, true)
    assert.deepEqual(resolveSetting(config, 'engine.name'), { value: 'godot', source: 'project.yaml' })
    assert.deepEqual(resolveCodeRoot(config), { status: 'ok', root: 'src', source: 'engine.name' })
  })

  it('tracks provenance per field when technical preference files contribute different fields', () => {
    const dir = project({
      '.dsh/docs/technical-preferences.md': '- **Primary Input**: Gamepad\n',
      'docs/technical-preferences.md': '- **Engine**: Godot 4.7\n- **Language**: GDScript\n',
      'src/main.gd': '',
    })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveCodeRoot(config), {
      status: 'ok',
      root: 'src',
      source: 'docs/technical-preferences.md',
    })
    const output = renderResolvedConfig(config, { keys: ['engine_values', 'specialists'] })
    assert.match(
      output,
      /^engine_values: name=Godot\(docs\/technical-preferences\.md\) version=4\.7\(docs\/technical-preferences\.md\) language=GDScript\(docs\/technical-preferences\.md\)$/mu,
    )
    assert.match(output, /^specialists: primary=godot-specialist\(engine\.name\)/mu)
  })

  it('rejects empty path flag values with a usage error', () => {
    const emptyTarget = runCli(['init', '--target=', '--dry-run', '--json'])
    assert.equal(emptyTarget.status, 2, emptyTarget.stderr)
    const emptyRoot = runCli(['config', 'get', 'modes.rigor', '--root='])
    assert.equal(emptyRoot.status, 2, emptyRoot.stderr)
  })

  it('derives a project.yaml JSON Schema from validation metadata', () => {
    const schema = configJsonSchema() as {
      $schema: string
      type: string
      properties: Record<string, { type?: string; enum?: string[]; properties?: Record<string, unknown>; items?: { type?: string } }>
    }
    assert.equal(schema.type, 'object')
    assert.match(schema.$schema, /json-schema\.org/u)
    assert.equal(schema.properties.schema_version?.type, 'string')
    const modes = schema.properties.modes as { properties?: Record<string, { enum?: string[] }> }
    assert.deepEqual(modes.properties?.rigor?.enum, ['minimal', 'standard', 'full'])
    const platform = schema.properties.platform as { properties?: Record<string, { type?: string; items?: { type?: string } }> }
    assert.equal(platform.properties?.targets?.type, 'array')
    assert.equal(platform.properties?.targets?.items?.type, 'string')
    const features = schema.properties.features as { properties?: Record<string, { type?: string; minimum?: number }> }
    assert.equal(features.properties?.read_guard_kb?.type, 'number')
    assert.equal(features.properties?.read_guard_kb?.minimum, 1)
    const engine = schema.properties.engine as { properties?: Record<string, { pattern?: string }> }
    const enginePattern = new RegExp(engine.properties?.name?.pattern ?? '$^', 'u')
    for (const accepted of ['Godot', 'godot', 'UNITY', 'web', 'Unreal Engine 5']) {
      assert.equal(enginePattern.test(accepted), true, accepted)
    }
    assert.equal(enginePattern.test('not-an-engine'), false)
  })

  it('serves the schema through config schema CLI output', () => {
    const result = runCli(['config', 'schema', '--json'])
    assert.equal(result.status, 0, result.stderr)
    const schema = JSON.parse(result.stdout) as { properties?: Record<string, unknown> }
    assert.ok(schema.properties?.modes !== undefined)
    assert.ok(schema.properties?.engine !== undefined)
  })
})
