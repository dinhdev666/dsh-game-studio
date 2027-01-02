/**
 * Studio configuration resolution.
 *
 * Precedence is local override, project YAML, legacy text mirror, rigor
 * expansion, then documented default. Invalid enum values are skipped so a
 * typo falls through instead of becoming effective configuration.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  childKeysAt,
  lookup,
  readYaml,
  scalarAt,
  type ParsedYaml,
  type YamlMap,
  type YamlValue,
} from './yaml.js'
import {
  loadEngineRows,
  normalizedScalarAt,
  normalizeNull,
  readTechnicalPreferences,
  renderEngineRow,
  renderInputMethods,
  stringListAt,
  type EngineRow,
  type TechnicalPreferences,
} from './engine.js'

export const STUDIO_ENUMS: Readonly<Record<string, readonly string[]>> = {
  'modes.review_mode': ['full', 'lean', 'solo'],
  'modes.rigor': ['minimal', 'standard', 'full'],
  'modes.workflow': ['minimal', 'standard', 'full'],
  'modes.automation': ['collaborative', 'guided', 'autonomous'],
  'modes.story_granularity': ['coarse', 'balanced', 'fine'],
  'docs.density': ['terse', 'balanced', 'thorough'],
  'qa.level': ['minimal', 'standard', 'full'],
  'team.size': ['individual', 'small', 'studio'],
  'performance.enforce': ['warn', 'block', 'off'],
  'platform.cert_tier': ['none', 'itch', 'steam', 'console'],
  'accessibility.target': ['none', 'standard', 'aaa'],
  'engine.name': ['Godot', 'Unity', 'Unreal', 'Web'],
  'project.stage': ['Concept', 'Systems Design', 'Technical Setup', 'Pre-Production', 'Production', 'Polish', 'Release'],
  'project.goal': ['jam', 'learn', 'hobby', 'portfolio', 'sell', 'early_access', 'publisher', 'mobile', 'other'],
  'testing.strict.logic': ['true', 'false'],
  'testing.strict.integration': ['true', 'false'],
  'testing.strict.visual': ['true', 'false'],
  'testing.strict.ui': ['true', 'false'],
  'testing.strict.config': ['true', 'false'],
  'features.session_state': ['on', 'off'],
  'features.read_guard': ['on', 'off', 'true', 'false'],
  // Keep aligned with the ON_VALUES/OFF_VALUES parser in src/hooks/guard-audit.ts.
  'features.guard_audit': ['on', 'off', 'true', 'false', 'yes', 'no', '1', '0'],
  'platform.online': ['true', 'false'],
  'workflow_overrides.edge_cases': ['true', 'false'],
  'workflow_overrides.tuning_knobs': ['true', 'false'],
  'workflow_overrides.art_bible_strict': ['true', 'false'],
  'updates.check': ['true', 'false'],
}

export const LOCALLY_OVERRIDABLE: ReadonlySet<string> = new Set([
  'modes.review_mode',
  'modes.automation',
  'modes.automation_always_ask',
  'team.size',
  'testing.strict.logic',
  'testing.strict.integration',
  'testing.strict.visual',
  'testing.strict.ui',
  'testing.strict.config',
  'performance.enforce',
  'features.session_state',
  'features.token_budget_warn_at',
  'features.read_guard',
  'features.read_guard_kb',
  'updates.check',
])

const DEFAULTS: Readonly<Record<string, string>> = {
  'modes.automation': 'collaborative',
  'modes.rigor': 'minimal',
  'performance.enforce': 'warn',
}

const RIGOR_EXPANSION: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  minimal: {
    'modes.workflow': 'minimal',
    'docs.density': 'terse',
    'qa.level': 'minimal',
    'modes.story_granularity': 'coarse',
    'modes.review_mode': 'solo',
    'team.size': 'individual',
  },
  standard: {
    'modes.workflow': 'standard',
    'docs.density': 'balanced',
    'qa.level': 'standard',
    'modes.story_granularity': 'balanced',
    'modes.review_mode': 'lean',
    'team.size': 'individual',
  },
  full: {
    'modes.workflow': 'full',
    'docs.density': 'thorough',
    'qa.level': 'full',
    'modes.story_granularity': 'fine',
    'modes.review_mode': 'full',
    'team.size': 'studio',
  },
}

const LEGACY_FILES: Readonly<Record<string, string>> = {
  'modes.review_mode': 'production/review-mode.txt',
  'project.stage': 'production/stage.txt',
}

const ALWAYS_ASK_DEFAULT = ['scope_changes', 'file_deletions', 'schema_changes'] as const
const STRICT_TEST_KINDS = ['logic', 'integration', 'visual', 'ui', 'config'] as const
const KEY_ALIASES: Readonly<Record<string, string>> = {
  'modes.rigor': 'rigor',
  'modes.review_mode': 'review_mode',
  'modes.automation': 'automation',
  'modes.automation_always_ask': 'automation_always_ask',
  'modes.workflow': 'workflow',
  'modes.story_granularity': 'story_granularity',
  'platform.cert_tier': 'cert_tier',
  goal: 'project.goal',
}
const GATE_LEVEL_DEFAULTS: Readonly<Record<string, string>> = {
  logic: 'blocking',
  integration: 'advisory',
  visual: 'blocking',
  ui: 'blocking',
  config: 'advisory',
}

const CONFIG_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['modes.rigor', 'rigor'],
  ['modes.review_mode', 'review_mode'],
  ['modes.automation', 'automation'],
  ['modes.workflow', 'workflow'],
  ['docs.density', 'docs.density'],
  ['modes.story_granularity', 'story_granularity'],
  ['qa.level', 'qa.level'],
  ['team.size', 'team.size'],
  ['project.stage', 'project.stage'],
  ['project.goal', 'project.goal'],
]

const DERIVED_CONFIG_LABELS: readonly string[] = [
  'automation_always_ask',
  'engine',
  'testing.strict',
  'performance.enforce',
  'platform.cert_tier',
  'cert_tier',
  'system_overrides',
  'gate_level',
  'engine_values',
  'specialists',
  'engine_row',
  'review_gate',
  'input_methods',
  'perf_budgets',
]

const ACCEPTED_CONFIG_KEYS: ReadonlySet<string> = new Set([
  ...CONFIG_LABELS.map(([, label]) => label),
  ...Object.keys(KEY_ALIASES),
  ...DERIVED_CONFIG_LABELS,
])

/** Requested `--keys` labels that the resolved-config renderer does not know. */
export function unknownConfigKeys(keys: readonly string[]): string[] {
  const unknown: string[] = []
  for (const raw of keys) {
    const key = raw.trim()
    if (key.length > 0 && !ACCEPTED_CONFIG_KEYS.has(key)) unknown.push(key)
  }
  return unknown
}

export interface Setting {
  readonly value: string
  readonly source: string
}

export interface StudioProjectConfig {
  readonly root: string
  readonly base: ParsedYaml
  readonly local?: ParsedYaml
  readonly notes: readonly string[]
}

/** One actionable configuration validation finding. */
export interface ConfigDiagnostic {
  readonly code: 'unknown-key' | 'wrong-shape' | 'invalid-enum' | 'out-of-range'
  readonly severity: 'error' | 'warning'
  readonly path: string
  readonly file: string
  readonly line?: number
  readonly message: string
}

/** Result of `config validate` and the JSON output of that command. */
export interface ConfigValidationReport {
  readonly root: string
  readonly valid: boolean
  readonly diagnostics: readonly ConfigDiagnostic[]
  readonly notes: readonly string[]
}

/** One precedence candidate considered while explaining a setting. */
export interface ConfigCandidate {
  readonly source: string
  readonly value?: string
  readonly present: boolean
  readonly valid: boolean
  readonly winner: boolean
  readonly detail?: string
}

/** Full precedence chain and winner for one dotted setting path. */
export interface ConfigExplanation {
  readonly path: string
  readonly value: string
  readonly source: string
  readonly candidates: readonly ConfigCandidate[]
}

/** Stable JSON envelope for `config resolve --json`. */
export interface ConfigResolveJson {
  readonly root: string
  readonly keys: readonly string[] | null
  readonly output: string
  readonly notes: readonly string[]
}

function enumValid(path: string, value: string): boolean {
  return enumMatches(path, value)
}

function enumMatches(path: string, value: string): boolean {
  const allowed = STUDIO_ENUMS[path]
  if (allowed === undefined) return true
  if (path === 'engine.name') {
    const lower = value.trim().toLowerCase()
    return allowed.some((entry) => lower === entry.toLowerCase() || (entry === 'Unreal' && lower.startsWith('unreal')))
  }
  return allowed.includes(value)
}

function stripYamlComment(raw: string): string {
  let quote: '"' | "'" | undefined
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index]
    if (quote === '"' && char === '\\') {
      index += 1
      continue
    }
    if (quote !== undefined) {
      if (char === quote) {
        if (quote === "'" && raw[index + 1] === "'") index += 1
        else quote = undefined
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '#' && (index === 0 || /\s/u.test(raw[index - 1] ?? ''))) return raw.slice(0, index).trimEnd()
  }
  return raw.trimEnd()
}

/**
 * Report repeated mapping keys with their line numbers. Repeated blocks are
 * merged and repeated leaves take the last value, but other YAML tools keep
 * only the last block, so the merge must never be silent.
 */
function duplicateKeyNotes(text: string): string[] {
  const notes: string[] = []
  const lines = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n').split('\n')
  const frames: Array<{ indent: number; path: string }> = []
  const seen = new Map<string, { line: number; merged: boolean }>()
  let blockIndent: number | undefined
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? ''
    if (/^[ \t]*$/u.test(raw) || /^[ \t]*#/u.test(raw)) continue
    const leading = /^[ \t]*/u.exec(raw)?.[0] ?? ''
    if (leading.includes('\t')) continue
    const indent = leading.length
    if (blockIndent !== undefined) {
      if (indent > blockIndent) continue
      blockIndent = undefined
    }
    const stripped = stripYamlComment(raw.slice(indent)).trim()
    if (stripped.length === 0 || stripped === '---' || stripped === '...') continue
    while (frames.length > 0 && (frames[frames.length - 1]?.indent ?? -1) >= indent) frames.pop()
    if (stripped === '-' || stripped.startsWith('- ')) continue
    const colon = stripped.indexOf(':')
    if (colon <= 0) continue
    const key = stripped.slice(0, colon).trim().replace(/^["']|["']$/gu, '')
    if (key.length === 0) continue
    const parent = frames[frames.length - 1]
    const path = parent === undefined || parent.path.length === 0 ? key : `${parent.path}.${key}`
    const rest = stripped.slice(colon + 1).trim()
    if (/^[|>][-+0-9]*$/u.test(rest)) {
      blockIndent = indent
      continue
    }
    const merged = rest.length === 0
    const previous = seen.get(path)
    if (previous === undefined) {
      seen.set(path, { line: index + 1, merged })
    } else {
      const behavior = previous.merged && merged
        ? 'read here as one merged block, but other YAML tools keep only the last. Combine them into one.'
        : 'only the last one is used. Delete the others.'
      notes.push(`duplicate key \`${path}\` (lines ${previous.line}, ${index + 1}): ${behavior}`)
    }
    if (merged) frames.push({ indent, path })
  }
  return notes
}

function invalidEnumNotes(data: YamlMap, local: boolean): string[] {
  const notes: string[] = []
  const add = (path: string, value: string, allowed: readonly string[]): void => {
    notes.push(`${local ? 'local: ' : ''}${path}: '${value}' is not a valid value (expected: ${allowed.join('|')}) — ignored, chain continued`)
  }
  for (const [path, allowed] of Object.entries(STUDIO_ENUMS)) {
    const value = scalarAt(data, path)
    if (value !== undefined && !enumMatches(path, value)) add(path, value, allowed)
  }
  // The legacy scalar shorthand shares the two boolean values of each leaf.
  const shorthand = scalarAt(data, 'testing.strict')
  if (shorthand !== undefined && shorthand !== 'true' && shorthand !== 'false') {
    add('testing.strict', shorthand, ['true', 'false'])
  }
  return notes
}

/** Load the two project configuration files and structural diagnostics. */
export function loadStudioConfig(root: string): StudioProjectConfig {
  const base = readYaml(join(root, 'project.yaml'))
  const local = readYaml(join(root, 'project.local.yaml'))
  const notes: string[] = []
  if (!base.exists) notes.push('project.yaml absent — defaults in use')
  else if (base.empty) notes.push('project.yaml is EMPTY — defaults in use')
  if (base.notes.length > 0) notes.push(`project.yaml: ${base.notes.join(', ')}`)
  if (base.exists) {
    const raw = base.text ?? ''
    notes.push(...duplicateKeyNotes(raw), ...invalidEnumNotes(base.data, false))
  }
  if (local.exists && !base.exists) notes.push('project.local.yaml has no project.yaml base — local overrides ignored')
  if (local.exists) {
    for (const path of leafPaths(local.data)) {
      if (!LOCALLY_OVERRIDABLE.has(path) && path !== 'schema_version' && !path.startsWith('framework.')) {
        notes.push(`local: not locally overridable, ignored — ${path} (move to project.yaml or delete)`)
      }
    }
    if (local.notes.length > 0) notes.push(`project.local.yaml: ${local.notes.join(', ')}`)
    const raw = local.text ?? ''
    notes.push(...duplicateKeyNotes(raw).map((note) => `local: ${note}`), ...invalidEnumNotes(local.data, true))
  }
  return { root, base, ...(local.exists ? { local } : {}), notes }
}

function leafPaths(value: Record<string, unknown>, prefix = ''): string[] {
  const paths: string[] = []
  for (const [key, child] of Object.entries(value)) {
    const path = prefix.length === 0 ? key : `${prefix}.${key}`
    if (typeof child === 'object' && child !== null && !Array.isArray(child)) {
      paths.push(...leafPaths(child as Record<string, unknown>, path))
    } else paths.push(path)
  }
  return paths
}

const KNOWN_SCALAR_PATHS: ReadonlySet<string> = new Set([
  ...Object.keys(STUDIO_ENUMS),
  'schema_version',
  'framework.version',
  'framework.last_upgraded',
  'project.name',
  'project.version',
  'project.genre',
  'project.kind',
  'testing.framework',
  'testing.strict',
  'strict_gate_checks',
  'platform.multiplayer',
  'platform.primary_input',
  'platform.gamepad_support',
  'platform.touch_support',
  'engine.version',
  'engine.language',
  'engine.rendering',
  'engine.physics',
  'engine.code_root',
  'engine.test_root',
  'specialists.code',
  'specialists.shader',
  'specialists.ui',
  'naming.classes',
  'naming.variables',
  'naming.constants',
  'naming.signals',
  'naming.files',
  'naming.scenes',
  'cadence.sprint_length',
  'cadence.milestone_length',
  'performance.target_framerate',
  'performance.frame_budget_ms',
  'performance.draw_call_limit',
  'performance.memory_ceiling_mb',
  'qa.coverage_minimum',
  'features.token_budget_warn_at',
  'features.read_guard_kb',
  'specialists.additional',
])

const KNOWN_LIST_PATHS: ReadonlySet<string> = new Set([
  'modes.automation_always_ask',
  'platform.targets',
  'specialists.additional',
])

const KNOWN_CONTAINER_PATHS: ReadonlySet<string> = new Set([
  'schema_version',
  'framework',
  'project',
  'modes',
  'workflow_overrides',
  'workflow_overrides.system_overrides',
  'docs',
  'testing',
  'testing.strict',
  'qa',
  'team',
  'platform',
  'engine',
  'specialists',
  'naming',
  'accessibility',
  'cadence',
  'performance',
  'commands',
  'features',
  'updates',
])

interface NumericRule {
  readonly min: number
  readonly max?: number
  readonly integer?: boolean
}

const NUMERIC_RULES: Readonly<Record<string, NumericRule>> = {
  'features.token_budget_warn_at': { min: 0, max: 1 },
  'features.read_guard_kb': { min: 1, integer: true },
  'qa.coverage_minimum': { min: 0, max: 100, integer: true },
  'performance.target_framerate': { min: 1 },
  'performance.frame_budget_ms': { min: 0.001 },
  'performance.draw_call_limit': { min: 1, integer: true },
  'performance.memory_ceiling_mb': { min: 1, integer: true },
}

function knownConfigPath(path: string): boolean {
  return KNOWN_SCALAR_PATHS.has(path)
    || KNOWN_LIST_PATHS.has(path)
    || KNOWN_CONTAINER_PATHS.has(path)
    || path.startsWith('commands.')
    || path.startsWith('workflow_overrides.system_overrides.')
}

type JsonSchemaNode = Record<string, unknown>

/** Derive a JSON Schema document for project.yaml from the validator metadata. */
export function configJsonSchema(): Record<string, unknown> {
  const root: JsonSchemaNode = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'DSH Game Studio project.yaml',
    type: 'object',
    properties: {},
    additionalProperties: false,
  }
  const objectAt = (segments: readonly string[]): JsonSchemaNode => {
    let node = root
    for (const segment of segments) {
      const properties = node.properties as Record<string, JsonSchemaNode>
      let child = properties[segment]
      if (child === undefined) {
        child = { type: 'object', properties: {}, additionalProperties: false }
        properties[segment] = child
      } else if (child.type !== 'object') {
        const branches = Array.isArray(child.anyOf) ? child.anyOf as JsonSchemaNode[] : [child]
        let objectBranch = branches.find((branch) => branch.type === 'object')
        if (objectBranch === undefined) {
          objectBranch = { type: 'object', properties: {}, additionalProperties: false }
          branches.push(objectBranch)
        }
        child = { anyOf: branches }
        properties[segment] = child
      }
      node = child.type === 'object'
        ? child
        : (child.anyOf as JsonSchemaNode[]).find((branch) => branch.type === 'object') as JsonSchemaNode
    }
    return node
  }
  const setPath = (path: string, leaf: JsonSchemaNode): void => {
    const segments = path.split('.')
    const name = segments.pop()
    if (name === undefined) return
    const parent = objectAt(segments)
    const properties = parent.properties as Record<string, JsonSchemaNode>
    const existing = properties[name]
    if (existing !== undefined && existing.type === 'object') {
      const branches = Array.isArray(existing.anyOf) ? existing.anyOf as JsonSchemaNode[] : [existing]
      properties[name] = { anyOf: [...branches, leaf] }
    } else properties[name] = leaf
  }
  for (const path of KNOWN_CONTAINER_PATHS) {
    if (KNOWN_SCALAR_PATHS.has(path) || KNOWN_LIST_PATHS.has(path)) continue
    objectAt(path.split('.'))
  }
  for (const path of KNOWN_SCALAR_PATHS) {
    const node: JsonSchemaNode = { type: NUMERIC_RULES[path] === undefined ? 'string' : 'number' }
    const allowed = STUDIO_ENUMS[path]
    if (path === 'engine.name') {
      node.pattern = '^\\s*(?:[Gg][Oo][Dd][Oo][Tt]|[Uu][Nn][Ii][Tt][Yy]|[Ww][Ee][Bb]|[Uu][Nn][Rr][Ee][Aa][Ll].*)\\s*$'
    } else if (allowed !== undefined) node.enum = [...allowed]
    const numeric = NUMERIC_RULES[path]
    if (numeric !== undefined) {
      node.minimum = numeric.min
      if (numeric.max !== undefined) node.maximum = numeric.max
      if (numeric.integer === true) node.multipleOf = 1
    }
    if (path === 'testing.strict') node.enum = ['true', 'false']
    setPath(path, node)
  }
  for (const path of KNOWN_LIST_PATHS) {
    setPath(path, { type: 'array', items: { type: 'string' } })
  }
  const commands = objectAt(['commands'])
  commands.additionalProperties = { type: 'string' }
  const systemOverrides = objectAt(['workflow_overrides', 'system_overrides'])
  systemOverrides.additionalProperties = { type: 'string' }
  return root
}

function mappingColon(text: string): number {
  let quote: '"' | "'" | undefined
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote === '"' && char === '\\') {
      index += 1
      continue
    }
    if (quote !== undefined) {
      if (char === quote) {
        if (quote === "'" && text[index + 1] === "'") index += 1
        else quote = undefined
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === ':') return index
  }
  return -1
}

/** Map dotted YAML keys to their 1-based line for diagnostics. */
function keyLineMap(text: string): Map<string, number> {
  const lines = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n').split('\n')
  const frames: Array<{ indent: number; path: string }> = []
  const locations = new Map<string, number>()
  let blockIndent: number | undefined
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? ''
    if (/^[ \t]*$/u.test(raw) || /^[ \t]*#/u.test(raw)) continue
    const leading = /^[ \t]*/u.exec(raw)?.[0] ?? ''
    if (leading.includes('\t')) continue
    const indent = leading.length
    if (blockIndent !== undefined) {
      if (indent > blockIndent) continue
      blockIndent = undefined
    }
    const stripped = stripYamlComment(raw.slice(indent)).trim()
    if (stripped.length === 0 || stripped === '---' || stripped === '...') continue
    while (frames.length > 0 && (frames[frames.length - 1]?.indent ?? -1) >= indent) frames.pop()
    if (stripped === '-' || stripped.startsWith('- ')) continue
    const colon = mappingColon(stripped)
    if (colon <= 0) continue
    const key = stripped.slice(0, colon).trim().replace(/^["']|["']$/gu, '')
    if (key.length === 0) continue
    const parent = frames[frames.length - 1]
    const path = parent === undefined || parent.path.length === 0 ? key : `${parent.path}.${key}`
    locations.set(path, index + 1)
    const rest = stripped.slice(colon + 1).trim()
    if (/^[|>][-+0-9]*$/u.test(rest)) {
      blockIndent = indent
      continue
    }
    if (rest.length === 0) frames.push({ indent, path })
  }
  return locations
}

function nullableNumeric(value: YamlValue): boolean {
  return value === '' || (typeof value === 'string' && ['~', 'null', 'Null', 'NULL'].includes(value))
}

function fileDiagnostics(data: YamlMap, file: string, raw: string): ConfigDiagnostic[] {
  const locations = keyLineMap(raw)
  const diagnostics: ConfigDiagnostic[] = []
  const add = (code: ConfigDiagnostic['code'], path: string, message: string): void => {
    const line = locations.get(path)
    diagnostics.push({
      code,
      severity: 'error',
      path,
      file,
      ...(line === undefined ? {} : { line }),
      message,
    })
  }
  for (const path of leafPaths(data)) {
    const value = lookup(data, path)
    if (value === undefined) continue
    if (!knownConfigPath(path)) {
      add('unknown-key', path, `unknown key \`${path}\``)
      continue
    }
    if (KNOWN_LIST_PATHS.has(path)) {
      if (typeof value === 'string' && ['~', 'null', 'Null', 'NULL'].includes(value)) continue
      if (!Array.isArray(value)) {
        add('wrong-shape', path, `\`${path}\` must be a YAML list`)
      } else if (value.some((entry) => typeof entry !== 'string')) {
        add('wrong-shape', path, `\`${path}\` list entries must be strings`)
      }
      continue
    }
    const numeric = NUMERIC_RULES[path]
    if (numeric !== undefined) {
      if (nullableNumeric(value)) continue
      if (typeof value !== 'string' || value.trim().length === 0 || !Number.isFinite(Number(value))) {
        add('wrong-shape', path, `\`${path}\` must be a number`)
        continue
      }
      const parsed = Number(value)
      const maximum = numeric.max === undefined ? '' : ` and at most ${numeric.max}`
      const integer = numeric.integer === true ? ' whole' : ''
      if (parsed < numeric.min || (numeric.max !== undefined && parsed > numeric.max) || (numeric.integer === true && !Number.isInteger(parsed))) {
        add('out-of-range', path, `\`${path}\` must be a${integer} number at least ${numeric.min}${maximum}, got ${value}`)
      }
      continue
    }
    if (typeof value !== 'string') {
      add('wrong-shape', path, `\`${path}\` must be a scalar value, not a list or mapping`)
      continue
    }
    const allowed = STUDIO_ENUMS[path]
    if (allowed !== undefined && value.length > 0 && !enumMatches(path, value)) {
      add('invalid-enum', path, `\`${path}\` must be one of ${allowed.join('|')}, got '${value}'`)
    } else if (path === 'testing.strict' && value.length > 0 && value !== 'true' && value !== 'false') {
      add('invalid-enum', path, `\`${path}\` must be true|false, got '${value}'`)
    }
  }
  return diagnostics
}

/** Validate project.yaml and project.local.yaml without changing resolution behavior. */
export function validateStudioConfig(config: StudioProjectConfig): ConfigValidationReport {
  const diagnostics: ConfigDiagnostic[] = []
  if (config.base.exists) {
    diagnostics.push(...fileDiagnostics(config.base.data, 'project.yaml', config.base.text ?? ''))
  }
  if (config.local?.exists === true) {
    diagnostics.push(...fileDiagnostics(config.local.data, 'project.local.yaml', config.local.text ?? ''))
  }
  diagnostics.sort((left, right) => {
    if (left.file !== right.file) return left.file.localeCompare(right.file)
    const line = (left.line ?? 0) - (right.line ?? 0)
    return line === 0 ? left.path.localeCompare(right.path) : line
  })
  return {
    root: config.root,
    valid: !diagnostics.some((entry) => entry.severity === 'error'),
    diagnostics,
    notes: [...config.notes],
  }
}

/** Explain the local -> base -> legacy -> rigor -> default chain for one path. */
export function explainSetting(config: StudioProjectConfig, path: string): ConfigExplanation {
  if (path.length === 0) return { path, value: '', source: 'unset', candidates: [] }
  const drafts: Array<{ source: string; raw?: string; applicable: boolean; detail?: string }> = []
  const localRaw = config.local?.exists === true ? scalarAt(config.local.data, path) : undefined
  drafts.push({
    source: 'project.local.yaml',
    ...(localRaw === undefined ? {} : { raw: localRaw }),
    applicable: LOCALLY_OVERRIDABLE.has(path) && config.local?.exists === true && config.base.exists,
    detail: !LOCALLY_OVERRIDABLE.has(path)
      ? 'not locally overridable'
      : config.base.exists ? 'no local override' : 'project.yaml base absent',
  })
  const baseRaw = config.base.exists ? scalarAt(config.base.data, path) : undefined
  drafts.push({
    source: 'project.yaml',
    ...(baseRaw === undefined ? {} : { raw: baseRaw }),
    applicable: config.base.exists,
    detail: config.base.exists ? 'no value' : 'project.yaml absent',
  })
  const legacyRaw = readLegacy(config.root, path)
  drafts.push({
    source: LEGACY_FILES[path] ?? 'legacy',
    ...(legacyRaw === undefined ? {} : { raw: legacyRaw }),
    applicable: LEGACY_FILES[path] !== undefined,
    detail: LEGACY_FILES[path] === undefined ? 'no legacy mirror' : 'no value',
  })
  const level = rigorLevel(config)
  const rigor = rigorValue(path, level)
  drafts.push({
    source: `rigor:${level}`,
    ...(rigor === undefined ? {} : { raw: rigor }),
    applicable: rigor !== undefined,
    detail: rigor === undefined ? 'rigor does not front this setting' : 'derived from rigor',
  })
  const fallback = DEFAULTS[path]
  drafts.push({
    source: 'default',
    ...(fallback === undefined ? {} : { raw: fallback }),
    applicable: fallback !== undefined,
    detail: fallback === undefined ? 'no terminal default' : 'documented default',
  })
  const candidates: ConfigCandidate[] = drafts.map((draft) => {
    const valid = draft.applicable && draft.raw !== undefined && enumValid(path, draft.raw)
    return {
      source: draft.source,
      ...(draft.raw === undefined ? {} : { value: draft.raw }),
      present: draft.raw !== undefined,
      valid,
      winner: false,
      ...(draft.detail === undefined ? {} : { detail: draft.detail }),
    }
  })
  const winner = candidates.find((entry) => entry.valid)
  if (winner !== undefined) {
    const index = candidates.indexOf(winner)
    const selected = candidates[index]
    if (selected !== undefined) candidates[index] = { ...selected, winner: true }
  }
  return {
    path,
    value: winner?.value ?? '',
    source: winner?.source ?? 'unset',
    candidates,
  }
}

/** JSON envelope for `config resolve --json`. */
export function resolveConfigJson(
  config: StudioProjectConfig,
  options: { keys?: readonly string[]; system?: string; engineRows?: readonly EngineRow[] } = {},
): ConfigResolveJson {
  const keys = options.keys === undefined || options.keys.length === 0 ? null : options.keys
  return {
    root: config.root,
    keys,
    output: renderResolvedConfig(config, options),
    notes: [
      ...config.notes,
      ...unknownConfigKeys(options.keys ?? []).map((key) => `unknown config key '${key}' — ignored`),
    ],
  }
}

function readLegacy(root: string, path: string): string | undefined {
  const rel = LEGACY_FILES[path]
  if (rel === undefined) return undefined
  let text: string
  try {
    text = readFileSync(join(root, rel), 'utf8')
  } catch {
    return undefined
  }
  for (const line of text.split('\n')) {
    const trimmed = line.replace(/\r$/u, '').trim()
    if (trimmed.length > 0) return trimmed
  }
  return undefined
}

export function rigorLevel(config: Pick<StudioProjectConfig, 'base'>): string {
  const raw = scalarAt(config.base.data, 'modes.rigor')
  return raw !== undefined && enumValid('modes.rigor', raw) ? raw : DEFAULTS['modes.rigor'] ?? 'minimal'
}

function rigorValue(path: string, level: string): string | undefined {
  if (path === 'modes.rigor') return undefined
  return RIGOR_EXPANSION[level]?.[path]
}

function validated(path: string, value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0) return undefined
  return enumValid(path, value) ? value : undefined
}

/** Resolve one dotted setting path and report where the winning value came from. */
export function resolveSetting(config: StudioProjectConfig, path: string): Setting {
  if (path.length === 0) return { value: '', source: 'unset' }
  const configured = configuredScalar(config, path, true)
  if (configured !== undefined) return configured
  const legacy = validated(path, readLegacy(config.root, path))
  if (legacy !== undefined) return { value: legacy, source: LEGACY_FILES[path] ?? 'legacy' }
  const level = rigorLevel(config)
  const derived = rigorValue(path, level)
  if (derived !== undefined) return { value: derived, source: `rigor:${level}` }
  const fallback = DEFAULTS[path]
  if (fallback !== undefined) return { value: fallback, source: 'default' }
  return { value: '', source: 'unset' }
}

function configuredScalar(config: StudioProjectConfig, path: string, requireExistingBase: boolean): Setting | undefined {
  if (LOCALLY_OVERRIDABLE.has(path) && config.local?.exists === true && config.base.exists) {
    const local = validated(path, scalarAt(config.local.data, path))
    if (local !== undefined) return { value: local, source: 'project.local.yaml' }
  }
  if (!requireExistingBase || config.base.exists) {
    const base = validated(path, scalarAt(config.base.data, path))
    if (base !== undefined) return { value: base, source: 'project.yaml' }
  }
  return undefined
}

function effectiveScalar(config: StudioProjectConfig, path: string): Setting {
  return configuredScalar(config, path, false) ?? { value: '', source: 'unset' }
}

function alwaysAsk(config: StudioProjectConfig): { values: readonly string[]; source: string } {
  if (config.local?.exists === true && config.base.exists) {
    const local = stringListAt(config.local.data, 'modes.automation_always_ask')
    if (local !== undefined) return { values: local, source: 'project.local.yaml' }
  }
  if (config.base.exists) {
    const base = stringListAt(config.base.data, 'modes.automation_always_ask')
    if (base !== undefined) return { values: base, source: 'project.yaml' }
  }
  return { values: ALWAYS_ASK_DEFAULT, source: 'default' }
}

function testingStrict(config: StudioProjectConfig): string {
  const fields: string[] = []
  const legacyScalar = validated('testing.strict.logic', scalarAt(config.base.data, 'testing.strict'))
  for (const kind of STRICT_TEST_KINDS) {
    const leaf = effectiveScalar(config, `testing.strict.${kind}`)
    const value = leaf.value.length > 0 ? leaf.value : legacyScalar ?? 'unset'
    fields.push(`${kind}=${value}`)
  }
  return `${fields.join(' ')} (unset = each skill applies its own default)`
}

function gateLevel(config: StudioProjectConfig): string {
  const legacy = validated('testing.strict.logic', scalarAt(config.base.data, 'testing.strict'))
  const fields: string[] = []
  for (const kind of STRICT_TEST_KINDS) {
    const leaf = effectiveScalar(config, `testing.strict.${kind}`)
    let value: string | undefined
    let source = leaf.source
    if (leaf.value === 'true' || leaf.value === 'false') {
      value = leaf.value === 'true' ? 'blocking' : 'advisory'
    } else if (legacy === 'true' || legacy === 'false') {
      value = legacy === 'true' ? 'blocking' : 'advisory'
      source = 'testing.strict'
    }
    if (value === undefined) {
      value = GATE_LEVEL_DEFAULTS[kind] ?? 'advisory'
      source = kind === 'config' ? 'default; /smoke-check: blocking' : 'default'
    }
    fields.push(`${kind}=${value}(${source})`)
  }
  return fields.join(' ')
}

function engineLine(config: StudioProjectConfig): string {
  const name = normalizedScalarAt(config.base.data, 'engine.name')
  const version = normalizedScalarAt(config.base.data, 'engine.version')
  if (name === undefined) return 'unset (fall back to .dsh/docs/technical-preferences.md)'
  return `${name}${version === undefined ? '' : ` ${version}`} (project.yaml)`
}

interface EngineValue {
  readonly value: string | undefined
  readonly source: string | undefined
}

interface EngineValues {
  readonly name: EngineValue
  readonly version: EngineValue
  readonly language: EngineValue
  readonly preferences: TechnicalPreferences
}

function projectEngineValue(config: StudioProjectConfig, field: string): EngineValue {
  const value = normalizedScalarAt(config.base.data, `engine.${field}`)
  return { value, source: value === undefined ? undefined : 'project.yaml' }
}

function resolvedEngineValues(
  config: StudioProjectConfig,
  preferences: TechnicalPreferences = readTechnicalPreferences(config.root),
): EngineValues {
  let name = projectEngineValue(config, 'name')
  let version = projectEngineValue(config, 'version')
  let language = projectEngineValue(config, 'language')
  // The legacy Engine line holds name and version together ("Godot 4.7",
  // "Unreal Engine 5.4"). Its last word is the version when it starts with a digit.
  const legacyLine = preferences.fields.Engine
  if ((name.value === undefined || version.value === undefined) && legacyLine !== undefined) {
    const legacySource = preferences.fieldSources.Engine ?? preferences.source
    const split = legacyLine.lastIndexOf(' ')
    const last = split < 0 ? legacyLine : legacyLine.slice(split + 1)
    if (/^[0-9]/u.test(last)) {
      if (version.value === undefined) version = { value: last, source: legacySource }
      if (name.value === undefined && split > 0) name = { value: legacyLine.slice(0, split).trimEnd(), source: legacySource }
    } else if (name.value === undefined) {
      name = { value: legacyLine, source: legacySource }
    }
  }
  if (language.value === undefined) {
    const legacyLanguage = normalizeNull(preferences.fields.Language)
    if (legacyLanguage !== undefined) {
      language = { value: legacyLanguage, source: preferences.fieldSources.Language ?? preferences.source }
    }
  }
  return { name, version, language, preferences }
}

function taggedEngineValue(value: EngineValue): string {
  return value.value === undefined ? 'unset' : `${value.value}(${value.source ?? 'unset'})`
}

function engineValues(config: StudioProjectConfig, preferences?: TechnicalPreferences): string {
  const values = resolvedEngineValues(config, preferences)
  return `name=${taggedEngineValue(values.name)} version=${taggedEngineValue(values.version)} language=${taggedEngineValue(values.language)}`
}

function perfBudgets(config: StudioProjectConfig): string {
  const keys = ['target_framerate', 'frame_budget_ms', 'draw_call_limit', 'memory_ceiling_mb']
  return `${keys.map((key) => `${key}=${normalizedScalarAt(config.base.data, `performance.${key}`) ?? 'unset'}`).join(' ')} (project.yaml)`
}

function specialists(config: StudioProjectConfig, preferences?: TechnicalPreferences): string {
  const values = resolvedEngineValues(config, preferences)
  const legacyPreferences = values.preferences
  const engine = (values.name.value ?? '').toLowerCase()
  let primary: string | undefined
  let primarySource = 'engine.name'
  if (engine === 'godot') primary = 'godot-specialist'
  else if (engine === 'unity') primary = 'unity-specialist'
  else if (engine.startsWith('unreal')) primary = 'unreal-specialist'
  else if (engine === 'web') primary = 'lead-programmer'
  if (primary === undefined) {
    primary = normalizeNull(legacyPreferences.fields.Primary)
    primarySource = legacyPreferences.fieldSources.Primary ?? legacyPreferences.source
  }
  const sources: string[] = []
  let code: string | undefined
  let shader: string | undefined
  let ui: string | undefined
  let additional: string | undefined
  let source = 'project.yaml'
  if (childKeysAt(config.base.data, 'specialists').length > 0) {
    code = normalizedScalarAt(config.base.data, 'specialists.code')
    shader = normalizedScalarAt(config.base.data, 'specialists.shader')
    ui = normalizedScalarAt(config.base.data, 'specialists.ui')
    additional = stringListAt(config.base.data, 'specialists.additional')?.join(', ')
  } else {
    const legacyField = (key: string): string | undefined => {
      const value = normalizeNull(legacyPreferences.fields[key])
      if (value !== undefined) sources.push(legacyPreferences.fieldSources[key] ?? legacyPreferences.source)
      return value
    }
    code = legacyField('Language/Code Specialist')
    shader = legacyField('Shader Specialist')
    ui = legacyField('UI Specialist')
    additional = legacyField('Additional Specialists')
    const uniqueSources = [...new Set(sources)]
    source = uniqueSources.length === 0
      ? 'no specialists block'
      : uniqueSources.length === 1 ? uniqueSources[0] as string : 'mixed'
    if (uniqueSources.length > 1) {
      const tagged = (value: string | undefined, key: string): string | undefined =>
        value === undefined ? undefined : `${value}(${legacyPreferences.fieldSources[key] ?? legacyPreferences.source})`
      code = tagged(code, 'Language/Code Specialist')
      shader = tagged(shader, 'Shader Specialist')
      ui = tagged(ui, 'UI Specialist')
      additional = tagged(additional, 'Additional Specialists')
    }
  }
  const primaryText = primary === undefined ? 'unset' : `${primary}(${primarySource})`
  return `primary=${primaryText} code=${code ?? 'unset'} shader=${shader ?? 'unset'} ui=${ui ?? 'unset'} additional=${additional ?? 'none'} (${source}; unset = skip that specialist)`
}

function reviewGate(config: StudioProjectConfig): string {
  const review = resolveSetting(config, 'modes.review_mode')
  const phase = review.value === 'lean' || review.value === 'full' ? 'run' : 'skip'
  const skill = review.value === 'full' ? 'run' : 'skip'
  return `skill-gates=${skill} phase-gates=${phase} (review_mode ${review.value}, ${review.source}; a --review flag overrides)`
}

function systemOverrides(config: StudioProjectConfig): string {
  const keys = childKeysAt(config.base.data, 'workflow_overrides.system_overrides')
  const pairs: string[] = []
  for (const key of keys) {
    const value = normalizedScalarAt(config.base.data, `workflow_overrides.system_overrides.${key}`)
    if (value !== undefined) pairs.push(`${key}=${value}`)
  }
  return pairs.length > 0 ? pairs.join(' ') : 'none'
}

function effectiveTier(config: StudioProjectConfig, path: string): Setting {
  const effective = effectiveScalar(config, path)
  if (effective.value.length > 0) return effective
  const resolved = resolveSetting(config, path)
  return resolved.value.length > 0 ? resolved : { value: '', source: 'unset' }
}

/** Render the resolved-config block requested by generated skills. */
export function renderResolvedConfig(
  config: StudioProjectConfig,
  options: { keys?: readonly string[]; system?: string; engineRows?: readonly EngineRow[] } = {},
): string {
  const requested = (options.keys ?? [])
    .map((key) => key.trim())
    .filter((key) => key.length > 0)
  const wanted = new Set(requested.map((key) => KEY_ALIASES[key] ?? key))
  const unknown = unknownConfigKeys(requested)
  const all = wanted.size === 0
  const want = (label: string): boolean => all || wanted.has(label)
  // Upstream emits derived lines only when they are named. The full block is
  // the core settings only, so asking for everything does not inflate the
  // per-skill bootstrap with values the skill did not request.
  const named = (label: string): boolean => !all && wanted.has(label)
  const bare = !all && wanted.size <= 2
  const engineRows = options.engineRows ?? loadEngineRows()
  const preferences = readTechnicalPreferences(config.root)
  const lines: string[] = []
  if (!bare) lines.push('=== DSH Game Studio Config (resolved: local -> yaml -> legacy -> default; use as-is) ===')
  for (const [path, label] of CONFIG_LABELS) {
    if (!want(label)) continue
    const setting = resolveSetting(config, path)
    lines.push(`${label}: ${setting.value.length > 0 ? setting.value : 'not set'} (${setting.source})`)
  }
  if (want('automation_always_ask')) {
    const configured = alwaysAsk(config)
    lines.push(`automation_always_ask: ${configured.values.join(', ')} (${configured.source === 'default' ? 'default' : 'configured'})`)
  }
  if (want('engine')) lines.push(`engine: ${engineLine(config)}`)
  if (want('testing.strict')) lines.push(`testing.strict: ${testingStrict(config)}`)
  if (want('performance.enforce')) {
    const setting = resolveSetting(config, 'performance.enforce')
    lines.push(`performance.enforce: ${setting.value} (${effectiveTier(config, 'performance.enforce').source})`)
  }
  if (want('platform.cert_tier') || want('cert_tier')) {
    const setting = effectiveScalar(config, 'platform.cert_tier')
    lines.push(`platform.cert_tier: ${setting.value.length > 0 ? setting.value : '(unset — ask which platforms are in scope)'}`)
  }
  if (want('system_overrides')) lines.push(`system_overrides: ${systemOverrides(config)}`)
  if (named('gate_level')) lines.push(`gate_level: ${gateLevel(config)}`)
  if (named('engine_values')) lines.push(`engine_values: ${engineValues(config, preferences)}`)
  if (named('specialists')) lines.push(`specialists: ${specialists(config, preferences)}`)
  if (named('engine_row')) lines.push(renderEngineRow(config, engineRows, preferences))
  if (named('review_gate')) lines.push(`review_gate: ${reviewGate(config)}`)
  if (named('input_methods')) lines.push(renderInputMethods(config, preferences))
  if (named('perf_budgets')) lines.push(`perf_budgets: ${perfBudgets(config)}`)
  if (options.system !== undefined && options.system.length > 0) {
    const override = scalarAt(config.base.data, `workflow_overrides.system_overrides.${options.system}`)
    if (override !== undefined) lines.push(`workflow[${options.system}]: ${override} (system_overrides)`)
    else {
      const workflow = resolveSetting(config, 'modes.workflow')
      lines.push(`workflow[${options.system}]: ${workflow.value} (no override — project value)`)
    }
  }
  const notes = [
    ...config.notes,
    ...unknown.map((key) => `unknown config key '${key}' — ignored`),
  ]
  if (!bare || notes.length > 0) lines.push(`notes: ${notes.length > 0 ? notes.join('; ') : 'none'}`)
  if (!bare) {
    if (all) {
      lines.push('Values above are fully resolved. Use them as-is.')
      lines.push('An inline --review flag, if passed, overrides review_mode.')
    }
    lines.push('=== end ===')
  }
  return `${lines.join('\n')}\n`
}
