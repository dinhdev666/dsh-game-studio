/**
 * Engine-aware folder, command and platform resolution.
 *
 * The table under `studio/engines/engines.tsv` is the single source of truth
 * for engine folders and default commands. An explicit `engine.code_root` or
 * `engine.test_root` override is validated against the real directory tree and
 * never silently falls back to the engine default when it is unusable.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { childKeysAt, lookup, scalarAt, type YamlMap, type YamlValue } from './yaml.js'
import type { StudioProjectConfig } from './studio-config.js'

export interface EngineRow {
  readonly engine: string
  readonly code_root: string
  readonly test_root: string
  readonly asset_root: string
  readonly run: string
  readonly build: string
  readonly test: string
  readonly smoke: string
}

export interface RootResolution {
  readonly status: 'ok' | 'invalid' | 'unset'
  readonly root?: string
  readonly source?: string
  readonly reason?: string
}

export interface EngineNameResolution {
  readonly name?: string
  readonly source?: string
}

export interface TechnicalPreferences {
  readonly fields: Readonly<Record<string, string>>
  readonly source: string
  readonly fieldSources: Readonly<Record<string, string>>
}

export const ENGINE_TABLE_RELATIVE = '.dsh/engines/engines.tsv'
const LEGACY_PREFERENCES = '.dsh/docs/technical-preferences.md'
const FALLBACK_PREFERENCES = 'docs/technical-preferences.md'
const FRAMEWORK_FOLDERS = new Set(['.dsh', '.git', 'production', 'design', 'docs', 'tests', 'studio-tests', 'prototypes'])
const TEST_FRAMEWORK_FOLDERS = new Set(['.dsh', '.git', 'production', 'design', 'docs', 'studio-tests', 'prototypes'])
const NULL_WORDS = new Set(['', '~', 'null', 'Null', 'NULL'])

/** Built-in fallback mirrors the packaged engine table for hosts without a workspace copy. */
export const DEFAULT_ENGINE_ROWS: readonly EngineRow[] = [
  {
    engine: 'Godot', code_root: 'src', test_root: 'tests', asset_root: 'assets',
    run: 'godot --path . --windowed --resolution 1280x720', build: '-',
    test: 'godot --headless -s -d --remote-debug tcp://127.0.0.1:0 res://addons/gdUnit4/bin/GdUnitCmdTool.gd -a res://tests --ignoreHeadlessMode',
    smoke: 'godot --headless --quit-after 5',
  },
  { engine: 'Unity', code_root: 'Assets', test_root: 'Assets/Tests', asset_root: 'Assets', run: '-', build: '-', test: '-', smoke: '-' },
  { engine: 'Unreal', code_root: 'Source', test_root: 'Source/<Module>/Private/Tests', asset_root: 'Content', run: '-', build: '-', test: '-', smoke: '-' },
  { engine: 'Web', code_root: 'src', test_root: 'tests', asset_root: 'assets', run: 'npm run dev', build: 'npm run build', test: 'npm test', smoke: 'npm run smoke' },
]

/** Read a tab-separated engine table. Missing or malformed tables return the built-in rows. */
export function readEngineTable(path?: string): readonly EngineRow[] {
  if (path === undefined) return DEFAULT_ENGINE_ROWS
  try {
    const lines = readFileSync(path, 'utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u)
    const header = lines[0]?.split('\t') ?? []
    const expected = ['engine', 'code_root', 'test_root', 'asset_root', 'run', 'build', 'test', 'smoke']
    if (header.length < expected.length || expected.some((name, index) => header[index] !== name)) return DEFAULT_ENGINE_ROWS
    const rows: EngineRow[] = []
    for (const line of lines.slice(1)) {
      if (line.trim().length === 0 || line.startsWith('#')) continue
      const raw = line.split('\t')
      if (raw.length < expected.length) continue
      const cell = (index: number): string => {
        const value = raw[index]
        return value === undefined || value.length === 0 ? '-' : value
      }
      rows.push({
        engine: cell(0),
        code_root: cell(1),
        test_root: cell(2),
        asset_root: cell(3),
        run: cell(4),
        build: cell(5),
        test: cell(6),
        smoke: cell(7),
      })
    }
    return rows.length > 0 ? rows : DEFAULT_ENGINE_ROWS
  } catch {
    return DEFAULT_ENGINE_ROWS
  }
}

/** Locate the packaged engine table in the repository or inside `.dsh/runtime/`. */
export function loadEngineRows(): readonly EngineRow[] {
  const candidates = [
    fileURLToPath(new URL('../../engines/engines.tsv', import.meta.url)),
    fileURLToPath(new URL('../../studio/engines/engines.tsv', import.meta.url)),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return readEngineTable(candidate)
  }
  return DEFAULT_ENGINE_ROWS
}

/** Normalize the strings YAML callers use for null to an unset value. */
export function normalizeNull(value: string | undefined): string | undefined {
  if (value === undefined || NULL_WORDS.has(value)) return undefined
  return value
}

/** Read a scalar, treating quoted and unquoted YAML null spellings as unset. */
export function normalizedScalarAt(data: YamlMap, dottedPath: string): string | undefined {
  return normalizeNull(scalarAt(data, dottedPath))
}

/** A list of usable string entries, dropping empty and null placeholders. */
export function stringListAt(data: YamlMap, dottedPath: string): string[] | undefined {
  const value = lookup(data, dottedPath)
  if (!Array.isArray(value)) return undefined
  const strings: string[] = []
  for (const entry of value as readonly YamlValue[]) {
    if (typeof entry !== 'string') continue
    const normalized = normalizeNull(entry)
    if (normalized !== undefined) strings.push(normalized)
  }
  return strings.length > 0 ? strings : undefined
}

export function engineRowFor(rows: readonly EngineRow[], name: string | undefined): EngineRow | undefined {
  const want = name?.trim().toLowerCase() ?? ''
  if (want.length === 0) return undefined
  return rows.find((row) => {
    const candidate = row.engine.trim().toLowerCase()
    return want === candidate || (candidate === 'unreal' && want.startsWith('unreal'))
  })
}

/** Read the legacy technical-preferences fields and report which file supplied each field. */
export function readTechnicalPreferences(root: string): TechnicalPreferences {
  const preferred: Record<string, string> = {}
  const fallback: Record<string, string> = {}
  for (const [index, candidate] of [LEGACY_PREFERENCES, FALLBACK_PREFERENCES].entries()) {
    let text = ''
    try {
      text = readFileSync(join(root, candidate), 'utf8')
    } catch {
      continue
    }
    if (text.length === 0) continue
    const target = index === 0 ? preferred : fallback
    for (const line of text.split(/\r?\n/u)) {
      const match = /^\s*[-*]?\s*\*{0,2}([^*:]+?)\*{0,2}\s*:\s*(.*)$/u.exec(line)
      if (match?.[1] === undefined) continue
      const value = (match[2] ?? '').trim()
      if (value.length > 0 && !value.includes('TO BE CONFIGURED') && !value.startsWith('[')) target[match[1].trim()] = value
    }
  }
  // The initialized .dsh template contains only placeholders, so a populated
  // legacy docs/technical-preferences.md must still contribute. Fields from
  // the preferred file win when both files are usable.
  const fields: Record<string, string> = {}
  const fieldSources: Record<string, string> = {}
  for (const [key, value] of Object.entries(fallback)) {
    fields[key] = value
    fieldSources[key] = FALLBACK_PREFERENCES
  }
  for (const [key, value] of Object.entries(preferred)) {
    fields[key] = value
    fieldSources[key] = LEGACY_PREFERENCES
  }
  const source = Object.keys(preferred).length > 0
    ? LEGACY_PREFERENCES
    : Object.keys(fallback).length > 0 ? FALLBACK_PREFERENCES : LEGACY_PREFERENCES
  return { fields, source, fieldSources }
}

/** Resolve the configured engine name from project.yaml, then the legacy preferences record. */
export function resolveEngineName(config: StudioProjectConfig, preferences: TechnicalPreferences = readTechnicalPreferences(config.root)): EngineNameResolution {
  const configured = normalizedScalarAt(config.base.data, 'engine.name')
  if (configured !== undefined) return { name: configured, source: 'project.yaml' }
  const legacy = preferences.fields.Engine
  if (legacy === undefined) return {}
  const name = legacy.split(/\s+/u)[0]?.replace(/\*/gu, '')
  return name === undefined || name.length === 0
    ? {}
    : { name, source: preferences.fieldSources.Engine ?? preferences.source }
}

function directoryExists(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Validate an engine.code_root or engine.test_root override.
 * Returns undefined when the value is unset/placeholder, otherwise either
 * `{ root }` for a usable folder or `{ reason }` for an invalid one.
 */
export function validateRootOverride(root: string, raw: string | undefined, options: { testRoot?: boolean } = {}): { root?: string; reason?: string } | undefined {
  if (raw === undefined) return undefined
  const original = raw.replace(/\r/gu, '')
  if (original.length === 0 || original.startsWith('[') || ['~', 'null', 'Null', 'NULL'].includes(original)) return undefined
  const key = options.testRoot === true ? 'engine.test_root' : 'engine.code_root'
  if (original.includes('\\')) return { reason: `${key}: use / not \\ in '${original}'` }
  if (original.startsWith('/') || original.startsWith('~') || /^[A-Za-z]:/u.test(original)) return { reason: `${key}: absolute path '${original}'` }
  let value = original
  while (value.endsWith('/') || value.startsWith('./')) {
    if (value.endsWith('/')) value = value.slice(0, -1)
    if (value.startsWith('./')) value = value.slice(2)
  }
  if (value.length === 0) value = '.'
  if (value === '.') return { root: '.' }
  if (value.split('/').includes('..')) return { reason: `${key}: '..' not allowed in '${original}'` }
  if (value.includes('//') || value.split('/').includes('.')) return { reason: `${key}: '${original}' is not a plain folder path` }
  const segments = value.split('/')
  const first = segments[0] ?? ''
  const denied = options.testRoot === true ? TEST_FRAMEWORK_FOLDERS : FRAMEWORK_FOLDERS
  if (denied.has(first.toLowerCase())) return { reason: `${key}: framework folder '${first}'` }
  let parent = root
  let walked = ''
  for (const segment of segments) {
    const expected = walked.length === 0 ? segment : `${walked}/${segment}`
    const candidate = join(parent, segment)
    if (!directoryExists(candidate)) {
      let actual: string | undefined
      try {
        actual = readdirSync(parent).find((entry) => entry.toLowerCase() === segment.toLowerCase() && directoryExists(join(parent, entry)))
      } catch {
        actual = undefined
      }
      if (actual !== undefined) {
        const actualPath = walked.length === 0 ? actual : `${walked}/${actual}`
        return { reason: `${key}: spelled '${actualPath}' on disk, not '${expected}'` }
      }
      return { reason: `${key}: no folder '${expected}'` }
    }
    let exact = false
    try {
      exact = readdirSync(parent).includes(segment)
    } catch {
      exact = false
    }
    if (!exact) {
      let actual: string | undefined
      try {
        actual = readdirSync(parent).find((entry) => entry.toLowerCase() === segment.toLowerCase())
      } catch {
        actual = undefined
      }
      const actualPath = walked.length === 0 ? actual ?? segment : `${walked}/${actual ?? segment}`
      return { reason: `${key}: spelled '${actualPath}' on disk, not '${expected}'` }
    }
    parent = candidate
    walked = expected
  }
  return { root: walked }
}

function detectedCodeRoot(root: string): string | undefined {
  let found: string[] = []
  try {
    found = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && ['src', 'Assets', 'Source'].includes(entry.name))
      .map((entry) => entry.name)
  } catch {
    return undefined
  }
  return found.length === 1 ? found[0] : undefined
}

function rowSourceLabel(engine: EngineNameResolution): string {
  return engine.source === 'project.yaml' ? 'engine.name' : engine.source ?? 'unset'
}

/** Resolve the engine-specific game code root. */
export function resolveCodeRoot(
  config: StudioProjectConfig,
  rows: readonly EngineRow[] = loadEngineRows(),
  preferences: TechnicalPreferences = readTechnicalPreferences(config.root),
): RootResolution {
  const override = validateRootOverride(config.root, scalarAt(config.base.data, 'engine.code_root'))
  if (override?.root !== undefined) return { status: 'ok', root: override.root, source: 'engine.code_root' }
  if (override?.reason !== undefined) return { status: 'invalid', reason: override.reason }
  const engine = resolveEngineName(config, preferences)
  const row = engineRowFor(rows, engine.name)
  if (row !== undefined && row.code_root !== '-') {
    return { status: 'ok', root: row.code_root, source: rowSourceLabel(engine) }
  }
  const detected = detectedCodeRoot(config.root)
  return detected === undefined ? { status: 'unset', source: 'unset' } : { status: 'ok', root: detected, source: 'detected' }
}

/** Resolve the engine-specific test root. Unset never guesses a folder. */
export function resolveTestRoot(
  config: StudioProjectConfig,
  rows: readonly EngineRow[] = loadEngineRows(),
  preferences: TechnicalPreferences = readTechnicalPreferences(config.root),
): RootResolution {
  const override = validateRootOverride(config.root, scalarAt(config.base.data, 'engine.test_root'), { testRoot: true })
  if (override?.root !== undefined) return { status: 'ok', root: override.root, source: 'engine.test_root' }
  if (override?.reason !== undefined) return { status: 'invalid', reason: override.reason }
  const engine = resolveEngineName(config, preferences)
  const row = engineRowFor(rows, engine.name)
  if (row !== undefined && row.test_root !== '-') {
    return { status: 'ok', root: row.test_root, source: rowSourceLabel(engine) }
  }
  return { status: 'unset' }
}

/** Render the CLI line for `config resolve-code-root` and `config resolve-test-root`. */
export function formatRootResolution(resolution: RootResolution): string {
  if (resolution.status === 'ok') return `${resolution.root ?? ''}\t${resolution.source ?? 'unset'}`
  if (resolution.status === 'invalid') return `\tinvalid\t${resolution.reason ?? 'invalid'}`
  return '\tunset'
}

function rootDisplay(resolution: RootResolution): string {
  if (resolution.status === 'invalid') return `invalid(${resolution.reason ?? 'invalid'})`
  if (resolution.status !== 'ok' || resolution.root === undefined) return 'unset'
  return `${resolution.root}(${resolution.source ?? 'unset'})`
}

/** The `engine_row` derived line. */
export function renderEngineRow(
  config: StudioProjectConfig,
  rows: readonly EngineRow[],
  preferences: TechnicalPreferences = readTechnicalPreferences(config.root),
): string {
  const engine = resolveEngineName(config, preferences)
  const row = engineRowFor(rows, engine.name)
  const engineSource = engine.source === 'project.yaml' ? 'project.yaml' : engine.source ?? 'unset'
  let engineLabel: string
  if (engine.name === undefined) engineLabel = 'unset'
  else if (row === undefined) engineLabel = `${engine.name}(${engineSource}; not in the table)`
  else engineLabel = `${engine.name}(${engineSource})`
  const command = (value: string): string => value === '-' || value.length === 0 ? '-' : `"${value}"`
  const assetRoot = row?.asset_root ?? '-'
  return `engine_row: engine=${engineLabel} code_root=${rootDisplay(resolveCodeRoot(config, rows, preferences))} test_root=${rootDisplay(resolveTestRoot(config, rows, preferences))} asset_root=${assetRoot} run=${command(row?.run ?? '-')} build=${command(row?.build ?? '-')} test=${command(row?.test ?? '-')} smoke=${command(row?.smoke ?? '-')} (${ENGINE_TABLE_RELATIVE}; - = not in the table)`
}

function primaryInput(value: string): string {
  const lower = value.toLowerCase()
  const compact = lower.replace(/ /gu, '')
  if (['keyboard', 'mouse', 'keyboard/mouse', 'mouse/keyboard', 'keyboard+mouse', 'mouse+keyboard', 'keyboard&mouse', 'mouse&keyboard', 'keyboardandmouse', 'mouseandkeyboard', 'keyboard-mouse', 'kbm', 'kb/m', 'kb+m', 'm+kb', 'mkb'].includes(compact)) return 'keyboard/mouse'
  if (['gamepad', 'controller', 'gamecontroller', 'joypad'].includes(compact)) return 'gamepad'
  if (['touch', 'touchscreen'].includes(compact)) return 'touch'
  return lower
}

/** The `input_methods` derived line. */
export function renderInputMethods(
  config: StudioProjectConfig,
  preferences: TechnicalPreferences = readTechnicalPreferences(config.root),
): string {
  const platformKeys = childKeysAt(config.base.data, 'platform')
  const inputKeys = new Set(['targets', 'gamepad_support', 'touch_support', 'primary_input'])
  if (platformKeys.some((key) => inputKeys.has(key))) {
    const rawTargets = lookup(config.base.data, 'platform.targets')
    const targets = Array.isArray(rawTargets)
      ? rawTargets.filter((item): item is string => typeof item === 'string').map((item) => item.toLowerCase())
      : []
    const methods: string[] = []
    if (targets.includes('pc') || targets.includes('web')) methods.push('keyboard/mouse')
    const support = (key: string): string => (normalizedScalarAt(config.base.data, key) ?? '').toLowerCase()
    if (['full', 'partial'].includes(support('platform.gamepad_support'))) methods.push('gamepad')
    if (['full', 'partial'].includes(support('platform.touch_support'))) methods.push('touch')
    const rawPrimary = normalizedScalarAt(config.base.data, 'platform.primary_input') ?? ''
    const primary = primaryInput(rawPrimary)
    if (primary.length > 0 && !methods.includes(primary)) methods.push(primary)
    return `input_methods: ${methods.length > 0 ? methods.join(', ') : 'none'} (project.yaml platform; primary: ${rawPrimary.length > 0 ? rawPrimary : 'unset'})`
  }
  const declared = preferences.fields['Input Methods']
  if (declared !== undefined) {
    const declaredSource = preferences.fieldSources['Input Methods'] ?? preferences.source
    const primary = preferences.fields['Primary Input']
    const primarySource = preferences.fieldSources['Primary Input']
    const primaryText = primary === undefined
      ? 'unset'
      : primarySource !== undefined && primarySource !== declaredSource ? `${primary} (${primarySource})` : primary
    return `input_methods: ${declared} (${declaredSource}; primary: ${primaryText})`
  }
  if (platformKeys.length > 0) {
    return 'input_methods: unset (no input settings in project.yaml platform, no Input Methods line)'
  }
  return 'input_methods: unset (no platform block in project.yaml, no Input Methods line)'
}

/** Locate the engine table inside a project or plugin root. */
export function engineTablePath(root: string, relative = ENGINE_TABLE_RELATIVE): string | undefined {
  const path = join(root, relative)
  return existsSync(path) ? path : undefined
}
