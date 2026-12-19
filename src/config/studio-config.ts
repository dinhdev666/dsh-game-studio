/**
 * Studio configuration resolution.
 *
 * Precedence is local override, project YAML, legacy text mirror, rigor
 * expansion, then documented default. Invalid enum values are skipped so a
 * typo falls through instead of becoming effective configuration.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { arrayAt, childKeysAt, readYaml, scalarAt, type ParsedYaml } from './yaml.js'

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
]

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

export function hasEnum(path: string): boolean {
  return Object.hasOwn(STUDIO_ENUMS, path)
}

export function enumValid(path: string, value: string): boolean {
  const allowed = STUDIO_ENUMS[path]
  return allowed === undefined || allowed.includes(value)
}

/** Load the two project configuration files and structural diagnostics. */
export function loadStudioConfig(root: string): StudioProjectConfig {
  const base = readYaml(join(root, 'project.yaml'))
  const local = readYaml(join(root, 'project.local.yaml'))
  const notes: string[] = []
  if (!base.exists) notes.push('project.yaml absent — defaults in use')
  else if (base.empty) notes.push('project.yaml is EMPTY — defaults in use')
  if (base.notes.length > 0) notes.push(`project.yaml: ${base.notes.join(', ')}`)
  if (local.exists && !base.exists) notes.push('project.local.yaml has no project.yaml base — local overrides ignored')
  if (local.exists) {
    for (const path of leafPaths(local.data)) {
      if (!LOCALLY_OVERRIDABLE.has(path) && path !== 'schema_version' && !path.startsWith('framework.')) {
        notes.push(`local: not locally overridable, ignored — ${path} (move to project.yaml or delete)`)
      }
    }
    if (local.notes.length > 0) notes.push(`project.local.yaml: ${local.notes.join(', ')}`)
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
  if (LOCALLY_OVERRIDABLE.has(path) && config.local?.exists === true) {
    const local = validated(path, scalarAt(config.local.data, path))
    if (local !== undefined) return { value: local, source: 'project.local.yaml' }
  }
  if (config.base.exists) {
    const base = validated(path, scalarAt(config.base.data, path))
    if (base !== undefined) return { value: base, source: 'project.yaml' }
  }
  const legacy = validated(path, readLegacy(config.root, path))
  if (legacy !== undefined) return { value: legacy, source: LEGACY_FILES[path] ?? 'legacy' }
  const level = rigorLevel(config)
  const derived = rigorValue(path, level)
  if (derived !== undefined) return { value: derived, source: `rigor:${level}` }
  const fallback = DEFAULTS[path]
  if (fallback !== undefined) return { value: fallback, source: 'default' }
  return { value: '', source: 'unset' }
}

function effectiveScalar(config: StudioProjectConfig, path: string): Setting {
  if (LOCALLY_OVERRIDABLE.has(path) && config.local?.exists === true) {
    const local = validated(path, scalarAt(config.local.data, path))
    if (local !== undefined) return { value: local, source: 'project.local.yaml' }
  }
  const base = validated(path, scalarAt(config.base.data, path))
  if (base !== undefined) return { value: base, source: 'project.yaml' }
  return { value: '', source: 'unset' }
}

function alwaysAsk(config: StudioProjectConfig): { values: readonly string[]; source: string } {
  if (config.local?.exists === true) {
    const local = arrayAt(config.local.data, 'modes.automation_always_ask')
    if (local !== undefined) return { values: local, source: 'project.local.yaml' }
  }
  if (config.base.exists) {
    const base = arrayAt(config.base.data, 'modes.automation_always_ask')
    if (base !== undefined) return { values: base, source: 'project.yaml' }
  }
  return { values: ALWAYS_ASK_DEFAULT, source: 'default' }
}

function testingStrict(config: StudioProjectConfig): string {
  const fields: string[] = []
  const legacyScalar = validated('testing.strict.logic', scalarAt(config.base.data, 'testing.strict'))
  for (const kind of ['logic', 'integration', 'visual', 'ui', 'config']) {
    const leaf = effectiveScalar(config, `testing.strict.${kind}`)
    const value = leaf.value.length > 0 ? leaf.value : legacyScalar ?? 'unset'
    fields.push(`${kind}=${value}`)
  }
  return `${fields.join(' ')} (unset = each skill applies its own default)`
}

function gateLevel(config: StudioProjectConfig): string {
  const defaults: Record<string, string> = {
    logic: 'blocking',
    integration: 'advisory',
    visual: 'blocking',
    ui: 'blocking',
    config: 'advisory',
  }
  const legacy = validated('testing.strict.logic', scalarAt(config.base.data, 'testing.strict'))
  const fields: string[] = []
  for (const kind of ['logic', 'integration', 'visual', 'ui', 'config']) {
    const leaf = effectiveScalar(config, `testing.strict.${kind}`)
    let value: string | undefined
    let source = leaf.source
    if (leaf.value === 'true' || leaf.value === 'false') {
      value = leaf.value === 'true' ? 'blocking' : 'advisory'
    } else if (legacy === 'true' || legacy === 'false') {
      value = legacy === 'true' ? 'blocking' : 'advisory'
      source = 'project.yaml'
    }
    if (value === undefined) {
      value = defaults[kind] ?? 'advisory'
      source = kind === 'config' ? 'default; /smoke-check: blocking' : 'default'
    }
    fields.push(`${kind}=${value}(${source})`)
  }
  return fields.join(' ')
}

function engineLine(config: StudioProjectConfig): string {
  const name = scalarAt(config.base.data, 'engine.name')
  const version = scalarAt(config.base.data, 'engine.version')
  if (name === undefined) return 'unset (fall back to .dsh/docs/technical-preferences.md)'
  return `${name}${version === undefined ? '' : ` ${version}`} (project.yaml)`
}

function legacyTechnicalPreferences(root: string): Record<string, string> {
  const candidates = [join(root, '.dsh/docs/technical-preferences.md'), join(root, 'docs/technical-preferences.md')]
  const text = candidates.map((file) => { try { return readFileSync(file, 'utf8') } catch { return '' } }).find((body) => body.length > 0) ?? ''
  const fields: Record<string, string> = {}
  for (const name of ['Engine', 'Language']) {
    const match = new RegExp(`^\\s*[-*]?\\s*\\*{0,2}${name}\\*{0,2}\\s*:\\s*(.+)$`, 'imu').exec(text)
    const value = match?.[1]?.replace(/\r$/u, '').trim().replace(/^\[.*\]$/u, '')
    if (value !== undefined && value.length > 0) fields[name.toLowerCase()] = value
  }
  return fields
}

function engineValues(config: StudioProjectConfig): string {
  const fallback = legacyTechnicalPreferences(config.root)
  const name = effectiveScalar(config, 'engine.name')
  const version = effectiveScalar(config, 'engine.version')
  const language = effectiveScalar(config, 'engine.language')
  const parts: string[] = []
  if (name.value.length > 0) parts.push(`name=${name.value}(${name.source})`)
  else if (fallback.engine !== undefined) parts.push(`name=${fallback.engine}(.dsh/docs/technical-preferences.md)`)
  else parts.push('name=unset')
  if (version.value.length > 0) parts.push(`version=${version.value}(${version.source})`)
  else parts.push('version=unset')
  if (language.value.length > 0) parts.push(`language=${language.value}(${language.source})`)
  else if (fallback.language !== undefined) parts.push(`language=${fallback.language}(.dsh/docs/technical-preferences.md)`)
  else parts.push('language=unset')
  return parts.join(' ')
}

function perfBudgets(config: StudioProjectConfig): string {
  const keys = ['target_framerate', 'frame_budget_ms', 'draw_call_limit', 'memory_ceiling_mb']
  return `${keys.map((key) => `${key}=${scalarAt(config.base.data, `performance.${key}`) ?? 'unset'}`).join(' ')} (project.yaml)`
}

function specialists(config: StudioProjectConfig): string {
  const engine = scalarAt(config.base.data, 'engine.name') ?? ''
  const primaryByName: Record<string, string> = {
    Godot: 'godot-specialist',
    Unity: 'unity-specialist',
    Unreal: 'unreal-specialist',
    Web: 'lead-programmer',
  }
  const primary = primaryByName[engine]
  const root = config.base.data.specialists
  const nested = typeof root === 'object' && root !== null && !Array.isArray(root) ? root : undefined
  const read = (key: string): string => {
    const value = nested?.[key]
    return typeof value === 'string' && value.length > 0 ? value : 'unset'
  }
  const additional = nested?.additional
  const additionalText = Array.isArray(additional) ? additional.filter((item) => typeof item === 'string' && item.length > 0).join(', ') || 'none' : 'none'
  return `primary=${primary ?? 'unset'}(${primary === undefined ? 'unset' : 'engine.name'}) code=${read('code')} shader=${read('shader')} ui=${read('ui')} additional=${additionalText} (project.yaml; unset = skip that specialist)`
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
    const value = scalarAt(config.base.data, `workflow_overrides.system_overrides.${key}`)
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
  options: { keys?: readonly string[]; system?: string } = {},
): string {
  const wanted = new Set((options.keys ?? []).map((key) => key.trim()).filter((key) => key.length > 0))
  const all = wanted.size === 0
  const want = (label: string): boolean => all || wanted.has(label)
  const bare = !all && wanted.size <= 2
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
  if (want('gate_level')) lines.push(`gate_level: ${gateLevel(config)}`)
  if (want('engine_values')) lines.push(`engine_values: ${engineValues(config)}`)
  if (want('specialists')) lines.push(`specialists: ${specialists(config)}`)
  if (want('perf_budgets')) lines.push(`perf_budgets: ${perfBudgets(config)}`)
  if (want('review_gate')) lines.push(`review_gate: ${reviewGate(config)}`)
  if (options.system !== undefined && options.system.length > 0) {
    const override = scalarAt(config.base.data, `workflow_overrides.system_overrides.${options.system}`)
    if (override !== undefined) lines.push(`workflow[${options.system}]: ${override} (system_overrides)`)
    else {
      const workflow = resolveSetting(config, 'modes.workflow')
      lines.push(`workflow[${options.system}]: ${workflow.value} (no override — project value)`)
    }
  }
  if (!bare || config.notes.length > 0) lines.push(`notes: ${config.notes.length > 0 ? config.notes.join('; ') : 'none'}`)
  if (!bare) {
    if (all) {
      lines.push('Values above are fully resolved. Use them as-is.')
      lines.push('An inline --review flag, if passed, overrides review_mode.')
    }
    lines.push('=== end ===')
  }
  return `${lines.join('\n')}\n`
}

export function isStudioConfigFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile()
}
