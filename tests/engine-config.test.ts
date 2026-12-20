import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { runCli } from '../src/cli.js'
import {
  DEFAULT_ENGINE_ROWS,
  engineRowFor,
  formatRootResolution,
  loadEngineRows,
  readEngineTable,
  renderInputMethods,
  resolveCodeRoot,
  resolveTestRoot,
  validateRootOverride,
} from '../src/config/engine.js'
import { loadStudioConfig, renderResolvedConfig, resolveSetting } from '../src/config/studio-config.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()
const PACKAGE_ROOT = join(import.meta.dirname, '..')

function project(files: Record<string, string>): string {
  const dir = temporary.temp('dsh-game-studio-engine-')
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return dir
}

function captureRun(argv: readonly string[], packageRoot?: string): { code: number; stdout: string; stderr: string } {
  let stdout = ''
  let stderr = ''
  const originalOut = process.stdout.write
  const originalErr = process.stderr.write
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  }) as typeof process.stderr.write
  try {
    const code = runCli(argv, packageRoot === undefined ? {} : { packageRoot })
    return { code, stdout, stderr }
  } finally {
    process.stdout.write = originalOut
    process.stderr.write = originalErr
  }
}

describe('engine table resolution', () => {
  it('reads the packaged table and keeps the built-in fallback in step', () => {
    const table = readFileSync(join(PACKAGE_ROOT, 'studio', 'engines', 'engines.tsv'), 'utf8')
    const rows = readEngineTable(join(PACKAGE_ROOT, 'studio', 'engines', 'engines.tsv'))
    assert.equal(rows.length, 4)
    assert.deepEqual(rows, DEFAULT_ENGINE_ROWS)
    assert.deepEqual(loadEngineRows(), rows)
    assert.match(table, /^engine\tcode_root\ttest_root\tasset_root\trun\tbuild\ttest\tsmoke/mu)
  })

  it('matches engine names in any case and treats any unreal prefix as Unreal', () => {
    assert.equal(engineRowFor(DEFAULT_ENGINE_ROWS, 'godot')?.code_root, 'src')
    assert.equal(engineRowFor(DEFAULT_ENGINE_ROWS, 'UNITY')?.test_root, 'Assets/Tests')
    assert.equal(engineRowFor(DEFAULT_ENGINE_ROWS, 'Unreal Engine 5.4')?.engine, 'Unreal')
    assert.equal(engineRowFor(DEFAULT_ENGINE_ROWS, 'unreal')?.asset_root, 'Content')
    assert.equal(engineRowFor(DEFAULT_ENGINE_ROWS, ' Web ')?.run, 'npm run dev')
    assert.equal(engineRowFor(DEFAULT_ENGINE_ROWS, 'LÖVE'), undefined)
    assert.equal(engineRowFor(DEFAULT_ENGINE_ROWS, ''), undefined)
  })
})

describe('engine code and test roots', () => {
  it('uses the configured engine row and its upstream source label', () => {
    const godot = project({ 'project.yaml': 'engine:\n  name: Godot\n', 'src/main.gd': '' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(godot)), { status: 'ok', root: 'src', source: 'engine.name' })
    assert.equal(formatRootResolution(resolveTestRoot(loadStudioConfig(godot))), 'tests\tengine.name')

    const unity = project({ 'project.yaml': 'engine:\n  name: unity\n', 'Assets/Game.cs': '' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(unity)), { status: 'ok', root: 'Assets', source: 'engine.name' })
    assert.equal(formatRootResolution(resolveTestRoot(loadStudioConfig(unity))), 'Assets/Tests\tengine.name')

    const unreal = project({ 'project.yaml': 'engine:\n  name: Unreal Engine 5\n', 'Source/Game/Game.cpp': '' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(unreal)), { status: 'ok', root: 'Source', source: 'engine.name' })
    assert.equal(formatRootResolution(resolveTestRoot(loadStudioConfig(unreal))), 'Source/<Module>/Private/Tests\tengine.name')

    const web = project({ 'project.yaml': 'engine:\n  name: Web\n', 'src/main.ts': '' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(web)), { status: 'ok', root: 'src', source: 'engine.name' })
    assert.equal(formatRootResolution(resolveTestRoot(loadStudioConfig(web))), 'tests\tengine.name')
  })

  it('prefers a valid engine.code_root override and normalizes its spelling', () => {
    const dir = project({
      'project.yaml': 'engine:\n  name: Godot\n  code_root: ./scripts/game/\n  test_root: qa/unit\n',
      'src/main.gd': '',
      'scripts/game/main.gd': '',
      'qa/unit/rules.gd': '',
    })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveCodeRoot(config), { status: 'ok', root: 'scripts/game', source: 'engine.code_root' })
    assert.deepEqual(resolveTestRoot(config), { status: 'ok', root: 'qa/unit', source: 'engine.test_root' })
    const row = renderResolvedConfig(config, { keys: ['engine_row'] })
    assert.match(row, /engine=Godot\(project\.yaml\) code_root=scripts\/game\(engine\.code_root\) test_root=qa\/unit\(engine\.test_root\)/u)
    assert.match(row, /asset_root=assets run="godot --path \. --windowed --resolution 1280x720" build=-/u)
    assert.match(row, /smoke="godot --headless --quit-after 5" \(\.dsh\/engines\/engines\.tsv; - = not in the table\)/u)
  })

  it('reports a bad override as invalid instead of falling back to the engine folder', () => {
    const dir = project({ 'project.yaml': 'engine:\n  name: Godot\n  code_root: nowhere\n', 'src/main.gd': '' })
    const resolution = resolveCodeRoot(loadStudioConfig(dir))
    assert.deepEqual(resolution, { status: 'invalid', reason: "engine.code_root: no folder 'nowhere'" })
    assert.equal(formatRootResolution(resolution), "\tinvalid\tengine.code_root: no folder 'nowhere'")
    assert.match(renderResolvedConfig(loadStudioConfig(dir), { keys: ['engine_row'] }), /code_root=invalid\(engine\.code_root: no folder 'nowhere'\)/u)
  })

  it('rejects absolute, parent, framework and wrongly spelled folders', () => {
    const dir = project({ 'project.yaml': 'schema_version: 1\n', 'Scripts/main.gd': '', 'docs/a.md': '' })
    const check = (value: string): string | undefined => validateRootOverride(dir, value)?.reason
    assert.match(check('/tmp') ?? '', /absolute path/u)
    assert.match(check('~/game') ?? '', /absolute path/u)
    assert.match(check('C:\\game') ?? '', /use \/ not/u)
    assert.match(check('../other') ?? '', /'\.\.' not allowed/u)
    assert.match(check('docs') ?? '', /framework folder 'docs'/u)
    assert.match(check('scripts') ?? '', /spelled 'Scripts' on disk, not 'scripts'/u)
    assert.equal(check('.'), undefined)
    assert.deepEqual(validateRootOverride(dir, '.'), { root: '.' })
    assert.deepEqual(validateRootOverride(dir, '[TO BE CONFIGURED]'), undefined)
    assert.deepEqual(validateRootOverride(dir, '~'), undefined)
    assert.deepEqual(validateRootOverride(dir, 'null'), undefined)
  })

  it('accepts a flat web project at the repository root', () => {
    const dir = project({ 'project.yaml': 'engine:\n  name: Web\n  code_root: .\n', 'index.html': '<!doctype html>\n' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(dir)), { status: 'ok', root: '.', source: 'engine.code_root' })
  })

  it('detects an unambiguous tree when the configured engine is unknown or unset', () => {
    const unknown = project({ 'project.yaml': 'engine:\n  name: LÖVE\n', 'src/main.lua': '' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(unknown)), { status: 'ok', root: 'src', source: 'detected' })
    assert.deepEqual(resolveTestRoot(loadStudioConfig(unknown)), { status: 'unset' })

    const detected = project({ 'project.yaml': 'schema_version: 1\n', 'Assets/Game.cs': '' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(detected)), { status: 'ok', root: 'Assets', source: 'detected' })
    assert.equal(formatRootResolution(resolveTestRoot(loadStudioConfig(detected))), '\tunset')

    const ambiguous = project({ 'project.yaml': 'schema_version: 1\n', 'src/main.ts': '', 'Assets/Game.cs': '' })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(ambiguous)), { status: 'unset', source: 'unset' })
  })

  it('reads legacy technical preferences but never reads a locked local engine', () => {
    const legacy = project({
      '.dsh/docs/technical-preferences.md': '- **Engine**: Godot 4.7\n- **Language**: GDScript\n',
      'src/main.gd': '',
    })
    assert.deepEqual(resolveCodeRoot(loadStudioConfig(legacy)), {
      status: 'ok', root: 'src', source: '.dsh/docs/technical-preferences.md',
    })
    assert.equal(formatRootResolution(resolveTestRoot(loadStudioConfig(legacy))), 'tests\t.dsh/docs/technical-preferences.md')

    const locked = project({
      'project.yaml': 'engine:\n  name: Godot\n',
      'project.local.yaml': 'engine:\n  name: Unity\n  code_root: Assets/Game\n',
      'src/main.gd': '',
      'Assets/Game/Game.cs': '',
    })
    const config = loadStudioConfig(locked)
    assert.deepEqual(resolveCodeRoot(config), { status: 'ok', root: 'src', source: 'engine.name' })
    assert.equal(formatRootResolution(resolveCodeRoot(config)), 'src\tengine.name')
    assert.match(config.notes.join('; '), /local: not locally overridable, ignored — engine\.name/u)
  })

  it('validates engine.test_root separately and never guesses a test folder', () => {
    const dir = project({
      'project.yaml': 'engine:\n  name: Godot\n  test_root: tests/specs\n',
      'tests/specs/rules.gd': '',
    })
    assert.deepEqual(resolveTestRoot(loadStudioConfig(dir)), { status: 'ok', root: 'tests/specs', source: 'engine.test_root' })

    const bad = project({ 'project.yaml': 'engine:\n  name: Web\n  test_root: qa\n', 'tests/a.ts': '' })
    assert.deepEqual(resolveTestRoot(loadStudioConfig(bad)), { status: 'invalid', reason: "engine.test_root: no folder 'qa'" })

    const framework = project({ 'project.yaml': 'engine:\n  name: Web\n  test_root: docs\n', 'docs/a.md': '' })
    assert.deepEqual(resolveTestRoot(loadStudioConfig(framework)), { status: 'invalid', reason: "engine.test_root: framework folder 'docs'" })

    const projectRoot = project({ 'project.yaml': 'engine:\n  name: Web\n  test_root: .\n', 'index.html': '' })
    assert.deepEqual(resolveTestRoot(loadStudioConfig(projectRoot)), { status: 'ok', root: '.', source: 'engine.test_root' })
  })
})

describe('derived engine_row and input_methods lines', () => {
  it('prints derived lines only when they are named', () => {
    const dir = project({
      'project.yaml': 'engine:\n  name: Godot\nplatform:\n  targets: [PC]\n',
      'src/main.gd': '',
    })
    const config = loadStudioConfig(dir)
    const full = renderResolvedConfig(config)
    assert.match(full, /^engine: Godot \(project\.yaml\)$/mu)
    for (const label of ['gate_level', 'engine_values', 'specialists', 'engine_row', 'review_gate', 'input_methods', 'perf_budgets']) {
      assert.doesNotMatch(full, new RegExp(`^${label}:`, 'mu'), `${label} must be named to print`)
    }
    assert.match(full, /^testing\.strict:/mu)
    assert.match(full, /^performance\.enforce:/mu)
    assert.match(full, /^platform\.cert_tier:/mu)
    assert.match(full, /^system_overrides:/mu)

    const named = renderResolvedConfig(config, { keys: ['gate_level', 'engine_values', 'specialists', 'engine_row', 'review_gate', 'input_methods', 'perf_budgets'] })
    for (const label of ['gate_level', 'engine_values', 'specialists', 'engine_row', 'review_gate', 'input_methods', 'perf_budgets']) {
      assert.match(named, new RegExp(`^${label}: `, 'mu'))
    }
  })

  it('describes unknown engines and marks missing cells with dashes', () => {
    const dir = project({ 'project.yaml': 'engine:\n  name: LÖVE\n' })
    const line = renderResolvedConfig(loadStudioConfig(dir), { keys: ['engine_row'] })
    assert.match(line, /engine=LÖVE\(project\.yaml; not in the table\) code_root=unset test_root=unset asset_root=- run=- build=- test=- smoke=-/u)
  })

  it('derives input methods from platform targets, support levels and primary input', () => {
    const dir = project({
      'project.yaml': [
        'platform:',
        '  targets: [PC, Console]',
        '  primary_input: Gamepad',
        '  gamepad_support: Full',
        '  touch_support: Partial',
      ].join('\n'),
    })
    assert.equal(renderInputMethods(loadStudioConfig(dir)), 'input_methods: keyboard/mouse, gamepad, touch (project.yaml platform; primary: Gamepad)')

    const sparse = project({ 'project.yaml': 'platform:\n  targets: [Web]\n  primary_input: Keyboard & Mouse\n' })
    assert.equal(renderInputMethods(loadStudioConfig(sparse)), 'input_methods: keyboard/mouse (project.yaml platform; primary: Keyboard & Mouse)')

    const unknown = project({ 'project.yaml': 'platform:\n  targets: [Console]\n  primary_input: Stylus Pen\n' })
    assert.equal(renderInputMethods(loadStudioConfig(unknown)), 'input_methods: stylus pen (project.yaml platform; primary: Stylus Pen)')
  })

  it('falls back to technical-preferences input fields when no platform block exists', () => {
    const dir = project({
      '.dsh/docs/technical-preferences.md': [
        '- **Engine**: Godot 4.7',
        '- **Input Methods**: Keyboard, Gamepad',
        '- **Primary Input**: Gamepad',
      ].join('\n'),
    })
    assert.equal(renderInputMethods(loadStudioConfig(dir)), 'input_methods: Keyboard, Gamepad (.dsh/docs/technical-preferences.md; primary: Gamepad)')
    const absent = project({ 'project.yaml': 'schema_version: 1\n' })
    assert.equal(renderInputMethods(loadStudioConfig(absent)), 'input_methods: unset (no platform block in project.yaml, no Input Methods line)')
  })

  it('serves engine_row, input_methods and both root commands through the CLI', () => {
    const dir = project({
      'project.yaml': 'engine:\n  name: Godot\n  code_root: scripts\n  test_root: qa\nplatform:\n  targets: [PC]\n  primary_input: Controller\n',
      'src/main.gd': '',
      'scripts/main.gd': '',
      'qa/rules.gd': '',
    })
    const row = captureRun(['config', 'resolve', '--root', dir, '--keys', 'engine_row'])
    assert.equal(row.code, 0, row.stderr)
    assert.match(row.stdout, /^engine_row: engine=Godot\(project\.yaml\) code_root=scripts\(engine\.code_root\) test_root=qa\(engine\.test_root\)/u)
    const inputs = captureRun(['config', 'resolve', '--root', dir, '--keys', 'input_methods'])
    assert.equal(inputs.code, 0, inputs.stderr)
    assert.equal(inputs.stdout, 'input_methods: keyboard/mouse, gamepad (project.yaml platform; primary: Controller)\n')
    assert.equal(captureRun(['config', 'resolve-code-root', '--root', dir]).stdout, 'scripts\tengine.code_root\n')
    assert.equal(captureRun(['config', 'resolve-test-root', '--root', dir]).stdout, 'qa\tengine.test_root\n')
  })

  it('returns invalid reasons and unset from root CLI commands without failing', () => {
    const dir = project({ 'project.yaml': 'engine:\n  name: Godot\n  code_root: nowhere\n' })
    const badCode = captureRun(['config', 'resolve-code-root', '--root', dir])
    assert.equal(badCode.code, 0, badCode.stderr)
    assert.equal(badCode.stdout, "\tinvalid\tengine.code_root: no folder 'nowhere'\n")
    const badTest = captureRun(['config', 'resolve-test-root', '--root', dir])
    assert.equal(badTest.code, 0, badTest.stderr)
    assert.equal(badTest.stdout, 'tests\tengine.name\n')
    const unknown = project({ 'project.yaml': 'schema_version: 1\n' })
    assert.equal(captureRun(['config', 'resolve-test-root', '--root', unknown]).stdout, '\tunset\n')
  })
})

describe('legacy engine values and specialist routing', () => {
  it('splits the version from a legacy Engine line and falls back for specialists', () => {
    const dir = project({
      '.dsh/docs/technical-preferences.md': [
        '- **Engine**: Godot 4.7',
        '- **Language**: GDScript',
        '- **Language/Code Specialist**: godot-gdscript-specialist',
        '- **Shader Specialist**: godot-shader-specialist',
        '- **UI Specialist**: godot-ui-specialist',
        '- **Additional Specialists**: godot-specialist',
      ].join('\n'),
    })
    const output = renderResolvedConfig(loadStudioConfig(dir), { keys: ['engine_values', 'specialists'] })
    assert.match(output, /^engine_values: name=Godot\(\.dsh\/docs\/technical-preferences\.md\) version=4\.7\(\.dsh\/docs\/technical-preferences\.md\) language=GDScript\(\.dsh\/docs\/technical-preferences\.md\)$/mu)
    assert.match(output, /^specialists: primary=godot-specialist\(engine\.name\) code=godot-gdscript-specialist shader=godot-shader-specialist ui=godot-ui-specialist additional=godot-specialist \(\.dsh\/docs\/technical-preferences\.md; unset = skip that specialist\)$/mu)
  })

  it('splits multi-word engine names and routes unreal variants regardless of case', () => {
    const legacy = project({ '.dsh/docs/technical-preferences.md': '- **Engine**: Unreal Engine 5.4\n- **Language**: C++\n' })
    assert.match(renderResolvedConfig(loadStudioConfig(legacy), { keys: ['engine_values'] }), /name=Unreal Engine\(\.dsh\/docs\/technical-preferences\.md\) version=5\.4\(\.dsh\/docs\/technical-preferences\.md\) language=C\+\+/u)

    const lower = project({ 'project.yaml': 'engine:\n  name: unreal engine 5\n' })
    assert.match(renderResolvedConfig(loadStudioConfig(lower), { keys: ['specialists'] }), /primary=unreal-specialist\(engine\.name\)/u)

    const unknown = project({
      '.dsh/docs/technical-preferences.md': '- **Engine**: CustomEngine 2.0\n- **Primary**: legacy-primary\n- **Additional Specialists**: custom-specialist\n',
    })
    assert.match(renderResolvedConfig(loadStudioConfig(unknown), { keys: ['specialists'] }), /primary=legacy-primary\(\.dsh\/docs\/technical-preferences\.md\).*additional=custom-specialist \(\.dsh\/docs\/technical-preferences\.md;/u)
  })

  it('uses a project specialists block, maps Web to lead-programmer and drops null additions', () => {
    const dir = project({
      'project.yaml': [
        'engine:',
        '  name: Web',
        '  version: "5.4"',
        '  language: TypeScript',
        'specialists:',
        '  code: web-code-specialist',
        '  shader: "~"',
        '  ui: null',
        '  additional: [godot-specialist, null, "~", code-specialist]',
      ].join('\n'),
    })
    const output = renderResolvedConfig(loadStudioConfig(dir), { keys: ['engine_values', 'specialists'] })
    assert.match(output, /^engine_values: name=Web\(project\.yaml\) version=5\.4\(project\.yaml\) language=TypeScript\(project\.yaml\)$/mu)
    assert.match(output, /^specialists: primary=lead-programmer\(engine\.name\) code=web-code-specialist shader=unset ui=unset additional=godot-specialist, code-specialist \(project\.yaml; unset = skip that specialist\)$/mu)
  })

  it('treats quoted YAML null spellings as unset in derived values', () => {
    const dir = project({
      'project.yaml': [
        'engine:',
        '  name: Godot',
        '  version: "~"',
        '  language: "null"',
        'specialists:',
        '  code: "~"',
        '  shader: null',
        '  ui: ~',
        'performance:',
        '  target_framerate: "~"',
        '  frame_budget_ms: 16.67',
      ].join('\n'),
    })
    const output = renderResolvedConfig(loadStudioConfig(dir), { keys: ['engine_values', 'specialists', 'perf_budgets'] })
    assert.match(output, /^engine_values: name=Godot\(project\.yaml\) version=unset language=unset$/mu)
    assert.match(output, /^specialists: primary=godot-specialist\(engine\.name\) code=unset shader=unset ui=unset additional=none \(project\.yaml;/mu)
    assert.match(output, /^perf_budgets: target_framerate=unset frame_budget_ms=16\.67 draw_call_limit=unset memory_ceiling_mb=unset \(project\.yaml\)$/mu)
  })

  it('reports the legacy strict scalar provenance on gate_level', () => {
    const dir = project({ 'project.yaml': 'testing:\n  strict: true\n' })
    const line = renderResolvedConfig(loadStudioConfig(dir), { keys: ['gate_level'] })
    assert.equal(line, 'gate_level: logic=blocking(testing.strict) integration=blocking(testing.strict) visual=blocking(testing.strict) ui=blocking(testing.strict) config=blocking(testing.strict)\n')
  })
})

describe('CLI help and copied-runtime version', () => {
  it('lists rigor and resolve-test-root in help', () => {
    const help = captureRun(['--help'])
    assert.equal(help.code, 0)
    assert.match(help.stdout, /config resolve-code-root \[--root DIR\]/u)
    assert.match(help.stdout, /config resolve-test-root \[--root DIR\]/u)
    assert.match(help.stdout, /config rigor \[--root DIR\]/u)
    assert.match(help.stdout, /doctor\|verify \[--target DIR\] \[--json\]/u)
    assert.match(help.stdout, /config validate \[--root DIR\] \[--json\]/u)
    assert.match(help.stdout, /config explain PATH/u)
    assert.match(help.stdout, /qa compare --baseline FILE/u)
    assert.match(help.stdout, /qa record .*--allow-missing/u)
  })

  it('falls back to the initialized workspace marker for launcher --version', () => {
    const root = temporary.temp('dsh-game-studio-launcher-')
    const dsh = join(root, '.dsh')
    mkdirSync(dsh, { recursive: true })
    writeFileSync(join(dsh, 'game-studio.json'), JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
    const result = captureRun(['--version'], dsh)
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.stdout, '1.3.0\n')

    const absent = captureRun(['--version'], temporary.temp('dsh-game-studio-no-marker-'))
    assert.equal(absent.code, 0)
    assert.equal(absent.stdout, 'unknown\n')

    writeFileSync(join(dsh, 'package.json'), JSON.stringify({ version: '9.8.7' }))
    assert.equal(captureRun(['--version'], dsh).stdout, '9.8.7\n')
  })
})

describe('CLI argument validation', () => {
  it('rejects flag-looking option values and stray positionals without writing', () => {
    const missingTarget = join(temporary.temp('dsh-game-studio-cli-args-'), 'absent')
    const flagValue = captureRun(['status', '--target', '--json'])
    assert.equal(flagValue.code, 2)
    assert.match(flagValue.stderr, /--target needs a value/u)
    assert.equal(flagValue.stdout, '')

    const initExtra = captureRun(['init', '--target', missingTarget, 'unexpected'])
    assert.equal(initExtra.code, 2)
    assert.match(initExtra.stderr, /unexpected positional|takes no positional|unexpected argument/iu)
    assert.equal(existsSync(missingTarget), false)

    const dir = project({ 'project.yaml': 'modes:\n  rigor: standard\n' })
    const resolveExtra = captureRun(['config', 'resolve', '--root', dir, 'combat', 'ignored', '--keys', 'workflow'])
    assert.equal(resolveExtra.code, 2)
    const getExtra = captureRun(['config', 'get', 'modes.rigor', 'extra', '--root', dir])
    assert.equal(getExtra.code, 2)
    const rigorExtra = captureRun(['config', 'rigor', '--root', dir, 'extra'])
    assert.equal(rigorExtra.code, 2)
    const keysFlag = captureRun(['config', 'resolve', '--root', dir, '--keys', '--json'])
    assert.equal(keysFlag.code, 2)
    assert.match(keysFlag.stderr, /--keys needs a value/u)
  })

  it('supports an explicit -- terminator for positional values', () => {
    const dir = project({ 'project.yaml': 'modes:\n  rigor: standard\n' })
    const afterTerminator = captureRun(['config', 'get', '--root', dir, '--', 'modes.rigor'])
    assert.equal(afterTerminator.code, 0, afterTerminator.stderr)
    assert.equal(afterTerminator.stdout, 'standard\n')
  })
})

describe('sanitized legacy inputs', () => {
  it('ignores placeholders in technical preferences', () => {
    const dir = project({
      '.dsh/docs/technical-preferences.md': [
        '- **Engine**: [TO BE CONFIGURED]',
        '- **Language**: [TO BE CONFIGURED]',
        '- **Input Methods**: [TO BE CONFIGURED]',
        '- **Primary Input**: [TO BE CONFIGURED]',
      ].join('\n'),
    })
    const config = loadStudioConfig(dir)
    assert.match(renderResolvedConfig(config, { keys: ['engine_values'] }), /name=unset version=unset language=unset/u)
    assert.equal(renderInputMethods(config), 'input_methods: unset (no platform block in project.yaml, no Input Methods line)')
    assert.deepEqual(resolveSetting(config, 'modes.rigor'), { value: 'minimal', source: 'default' })
  })

  it('falls back to a populated legacy preferences file below placeholder .dsh defaults', () => {
    const dir = project({
      '.dsh/docs/technical-preferences.md': [
        '- **Engine**: [TO BE CONFIGURED]',
        '- **Language**: [TO BE CONFIGURED]',
        '- **Input Methods**: [TO BE CONFIGURED]',
      ].join('\n'),
      'docs/technical-preferences.md': [
        '- **Engine**: Godot 4.7',
        '- **Language**: GDScript',
        '- **Language/Code Specialist**: godot-gdscript-specialist',
        '- **Input Methods**: Keyboard, Gamepad',
        '- **Primary Input**: Gamepad',
      ].join('\n'),
      'src/main.gd': '',
    })
    const config = loadStudioConfig(dir)
    assert.deepEqual(resolveCodeRoot(config), {
      status: 'ok', root: 'src', source: 'docs/technical-preferences.md',
    })
    assert.equal(formatRootResolution(resolveTestRoot(config)), 'tests\tdocs/technical-preferences.md')
    assert.match(renderResolvedConfig(config, { keys: ['engine_values', 'specialists'] }), /name=Godot\(docs\/technical-preferences\.md\) version=4\.7\(docs\/technical-preferences\.md\) language=GDScript\(docs\/technical-preferences\.md\)/u)
    assert.equal(renderInputMethods(config), 'input_methods: Keyboard, Gamepad (docs/technical-preferences.md; primary: Gamepad)')

    const preferred = project({
      '.dsh/docs/technical-preferences.md': '- **Engine**: Unity 6\n- **Language**: C#\n',
      'docs/technical-preferences.md': '- **Engine**: Godot 4.7\n- **Language**: GDScript\n',
      'Assets/Game.cs': '',
    })
    const preferredConfig = loadStudioConfig(preferred)
    assert.deepEqual(resolveCodeRoot(preferredConfig), {
      status: 'ok', root: 'Assets', source: '.dsh/docs/technical-preferences.md',
    })
    assert.match(renderResolvedConfig(preferredConfig, { keys: ['engine_values'] }), /name=Unity\(\.dsh\/docs\/technical-preferences\.md\) version=6\(\.dsh\/docs\/technical-preferences\.md\) language=C#\(\.dsh\/docs\/technical-preferences\.md\)/u)
  })

  it('keeps legacy input methods when the platform block only has unrelated settings', () => {
    const dir = project({
      'project.yaml': 'platform:\n  online: false\n  cert_tier: steam\n',
      'docs/technical-preferences.md': [
        '- **Input Methods**: Keyboard, Gamepad',
        '- **Primary Input**: Gamepad',
      ].join('\n'),
    })
    assert.equal(renderInputMethods(loadStudioConfig(dir)), 'input_methods: Keyboard, Gamepad (docs/technical-preferences.md; primary: Gamepad)')
    const explicit = project({
      'project.yaml': 'platform:\n  online: false\n  targets: [PC]\n  primary_input: Controller\n',
      'docs/technical-preferences.md': '- **Input Methods**: Keyboard, Gamepad\n',
    })
    assert.equal(renderInputMethods(loadStudioConfig(explicit)), 'input_methods: keyboard/mouse, gamepad (project.yaml platform; primary: Controller)')
  })
})

describe('config validation and JSON CLI', () => {
  it('serves validate, explain and JSON config output through the root CLI', () => {
    const dir = project({
      'project.yaml': 'modes:\n  rigor: standard\n  reveiw_mode: full\n',
    })
    const validation = captureRun(['config', 'validate', '--root', dir, '--json'])
    assert.equal(validation.code, 1, validation.stderr)
    const report = JSON.parse(validation.stdout) as { valid: boolean; diagnostics: Array<{ path: string; code: string }> }
    assert.equal(report.valid, false)
    assert.ok(report.diagnostics.some((entry) => entry.path === 'modes.reveiw_mode' && entry.code === 'unknown-key'))

    const human = captureRun(['config', 'validate', '--root', dir])
    assert.equal(human.code, 1, human.stderr)
    assert.match(human.stdout, /project\.yaml:3.*unknown key.*modes\.reveiw_mode/iu)

    const clean = project({ 'project.yaml': 'modes:\n  rigor: standard\n' })
    const cleanValidation = captureRun(['config', 'validate', '--root', clean, '--json'])
    assert.equal(cleanValidation.code, 0, cleanValidation.stderr)
    assert.equal((JSON.parse(cleanValidation.stdout) as { valid: boolean }).valid, true)

    const explain = captureRun(['config', 'explain', 'modes.rigor', '--root', clean, '--json'])
    assert.equal(explain.code, 0, explain.stderr)
    const explained = JSON.parse(explain.stdout) as { path: string; value: string; source: string; candidates: Array<{ source: string; winner: boolean }> }
    assert.equal(explained.path, 'modes.rigor')
    assert.equal(explained.value, 'standard')
    assert.equal(explained.source, 'project.yaml')
    assert.equal(explained.candidates.find((entry) => entry.winner)?.source, 'project.yaml')

    const get = captureRun(['config', 'get', 'modes.rigor', '--root', clean, '--json'])
    assert.equal(get.code, 0, get.stderr)
    assert.deepEqual(JSON.parse(get.stdout), { path: 'modes.rigor', value: 'standard', source: 'project.yaml' })

    const resolved = captureRun(['config', 'resolve', '--root', clean, '--keys', 'rigor,automation', '--json'])
    assert.equal(resolved.code, 0, resolved.stderr)
    const resolvedJson = JSON.parse(resolved.stdout) as { root: string; keys: string[]; output: string; notes: string[] }
    assert.equal(resolvedJson.root, clean)
    assert.deepEqual(resolvedJson.keys, ['rigor', 'automation'])
    assert.match(resolvedJson.output, /^rigor: standard \(project\.yaml\)$/mu)
    assert.ok(Array.isArray(resolvedJson.notes))
  })

  it('rejects unknown --keys labels as a usage error without rendering success text', () => {
    const dir = project({ 'project.yaml': 'modes:\n  rigor: standard\n' })
    const result = captureRun(['config', 'resolve', '--root', dir, '--keys', 'reveiw_mode'])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /unknown config key.*reveiw_mode/iu)
    assert.equal(result.stdout, '')
  })
})
