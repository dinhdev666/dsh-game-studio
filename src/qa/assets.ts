/** Packaged QA asset loading and path resolution. */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { QA_LIMITS } from './limits.js'
import { resolveInside } from './paths.js'
import type {
  QaCatalog, QaCatalogAgent, QaCatalogSkill, QaHistory, QaHistoryEntry, QaHistoryInspection, QaHistoryRecord, QaRubricContext, QaScope,
} from './types.js'

export { isInside, resolveInside } from './paths.js'

export const QA_ASSET_DIR = 'qa'
export const QA_HISTORY_DIR = '.dsh/qa-state'
export const QA_HISTORY_FILE = 'records.json'
export const QA_SKILL_VERDICTS = ['COMPLIANT', 'WARNINGS', 'NON-COMPLIANT', 'NOT ASSESSED'] as const
export const QA_SPEC_VERDICTS = ['PASS', 'PARTIAL', 'FAIL', 'NOT ASSESSED'] as const
export const QA_CATEGORY_VERDICTS = ['PASS', 'WARNINGS', 'FAIL', 'NOT ASSESSED'] as const
export const QA_SKILL_CATEGORIES = ['gate', 'review', 'authoring', 'readiness', 'pipeline', 'analysis', 'team', 'sprint', 'utility'] as const
export const QA_AGENT_CATEGORIES = ['director', 'lead', 'specialist', 'engine', 'qa', 'operations'] as const
export const QA_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const
/** Safe target slug used for catalog names and report filenames. */
export const QA_TARGET_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/u

export interface QaEnvironment {
  readonly packageRoot: string
  readonly root: string
  readonly scope: QaScope
  readonly assetsDir: string
  readonly skillsDir: string
  readonly agentsDir: string
  readonly docsDir: string
  readonly stateDir?: string
}

export function toPosix(path: string): string {
  return path.split(sep).join('/')
}

export function isValidQaTargetName(name: string): boolean {
  return QA_TARGET_SLUG.test(name)
}

/**
 * Skills supplied by the adapted awesome-gamedev-agent-skills and opengame
 * reference catalogs. They ship their own trigger/catalog validation and are
 * outside the Claude Code Game Studios QA spec catalog.
 */
export function referenceSkillNames(env: QaEnvironment): Set<string> {
  const names = new Set<string>()
  const baseCandidates = [
    dirname(env.skillsDir),
    resolve(env.packageRoot, 'studio'),
    env.packageRoot,
  ]
  const seen = new Set<string>()
  for (const base of baseCandidates) {
    for (const catalog of ['awesome', 'opengame']) {
      const path = join(base, catalog, 'catalog.json')
      if (seen.has(path)) continue
      seen.add(path)
      try {
        const parsed = JSON.parse(readFileSync(path, 'utf8')) as { skills?: Array<{ name?: unknown }> }
        for (const entry of parsed.skills ?? []) if (typeof entry.name === 'string') names.add(entry.name)
      } catch { /* catalog absent in minimal fixtures */ }
    }
  }
  return names
}

/** Resolve the selected runtime scope. Workspace is preferred after initialization. */
export function resolveQaEnvironment(options: {
  readonly packageRoot: string
  readonly root?: string
  readonly scope?: QaScope
}): QaEnvironment {
  const packageRoot = resolve(options.packageRoot)
  const root = resolve(options.root ?? process.cwd())
  const initialized = existsSync(resolve(root, '.dsh/game-studio.json')) || existsSync(resolve(root, '.dsh/skills'))
  const scope = options.scope ?? (initialized ? 'workspace' : 'package')
  const packagedStudio = resolve(packageRoot, 'studio')
  // The project-local launcher runs a copied runtime from `<project>/.dsh/runtime/`.
  // That copy carries `.dsh/qa`, `.dsh/skills`, `.dsh/agents` and `.dsh/docs` directly
  // beside `runtime/`, with no `studio/` wrapper. Support both package layouts.
  const packagedRoot = existsSync(resolve(packagedStudio, 'qa', 'catalog.json'))
    ? packagedStudio
    : existsSync(resolve(packageRoot, 'qa', 'catalog.json'))
      ? packageRoot
      : packagedStudio
  if (scope === 'workspace') {
    return {
      packageRoot,
      root,
      scope,
      assetsDir: resolve(root, '.dsh', QA_ASSET_DIR),
      skillsDir: resolve(root, '.dsh', 'skills'),
      agentsDir: resolve(root, '.dsh', 'agents'),
      docsDir: resolve(root, '.dsh', 'docs'),
      stateDir: resolve(root, QA_HISTORY_DIR),
    }
  }
  return {
    packageRoot,
    root,
    scope,
    assetsDir: resolve(packagedRoot, QA_ASSET_DIR),
    skillsDir: resolve(packagedRoot, 'skills'),
    agentsDir: resolve(packagedRoot, 'agents'),
    docsDir: resolve(packagedRoot, 'docs'),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function catalogSkills(value: unknown): QaCatalogSkill[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result: QaCatalogSkill[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.name !== 'string' || !nonEmpty(item.spec) || !nonEmpty(item.category) || !nonEmpty(item.priority)) return undefined
    if (!QA_PRIORITIES.includes(item.priority as (typeof QA_PRIORITIES)[number])) return undefined
    result.push({ name: item.name, spec: item.spec, category: item.category, priority: item.priority as QaCatalogSkill['priority'] })
  }
  return result
}

function catalogAgents(value: unknown): QaCatalogAgent[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result: QaCatalogAgent[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.name !== 'string' || !nonEmpty(item.spec) || !nonEmpty(item.category)) return undefined
    result.push({ name: item.name, spec: item.spec, category: item.category })
  }
  return result
}

/** Read and structurally validate the packaged catalog. */
export function loadQaCatalog(assetsDir: string): QaCatalog {
  const path = resolveInside(assetsDir, 'catalog.json')
  if (path === undefined) throw new Error(`cannot read QA catalog under ${assetsDir}: path escapes QA assets`)
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`cannot read QA catalog at ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !isRecord(parsed.upstream) || !isRecord(parsed.templates)) {
    throw new Error(`QA catalog at ${path} has an unsupported shape`)
  }
  const skills = catalogSkills(parsed.skills)
  const agents = catalogAgents(parsed.agents)
  const upstream = parsed.upstream
  if (skills === undefined || agents === undefined || !Array.isArray(parsed.aliases)
    || !nonEmpty(upstream.name) || !nonEmpty(upstream.repository) || !nonEmpty(upstream.version)
    || !nonEmpty(upstream.commit) || !nonEmpty(upstream.license) || !nonEmpty(upstream.copyright)
    || !nonEmpty(parsed.templates.skill) || !nonEmpty(parsed.templates.agent)) {
    throw new Error(`QA catalog at ${path} is incomplete`)
  }
  const aliases: { name: string; target: string }[] = []
  for (const alias of parsed.aliases as unknown[]) {
    if (!isRecord(alias) || !nonEmpty(alias.name) || !nonEmpty(alias.target)) throw new Error(`QA catalog at ${path} has an invalid alias`)
    aliases.push({ name: alias.name, target: alias.target })
  }
  for (const entry of [...skills, ...agents]) {
    if (!isValidQaTargetName(entry.name)) throw new Error(`QA catalog at ${path} has an invalid target name ${JSON.stringify(entry.name)}`)
  }
  for (const alias of aliases) {
    if (!isValidQaTargetName(alias.name)) throw new Error(`QA catalog at ${path} has an invalid alias name ${JSON.stringify(alias.name)}`)
    if (!isValidQaTargetName(alias.target) || !skills.some((entry) => entry.name === alias.target)) {
      throw new Error(`QA catalog at ${path} has an invalid alias target ${JSON.stringify(alias.target)}`)
    }
  }
  return {
    schemaVersion: 1,
    upstream: {
      name: upstream.name,
      repository: upstream.repository,
      version: upstream.version,
      commit: upstream.commit,
      license: upstream.license,
      copyright: upstream.copyright,
    },
    skills,
    agents,
    aliases,
    templates: { skill: parsed.templates.skill, agent: parsed.templates.agent },
  }
}

export function findCatalogEntry(catalog: QaCatalog, name: string): QaCatalogSkill | QaCatalogAgent | undefined {
  return catalog.skills.find((entry) => entry.name === name) ?? catalog.agents.find((entry) => entry.name === name)
}

export function loadQaText(assetsDir: string, relativePath: string): string {
  const path = resolveInside(assetsDir, relativePath)
  if (path === undefined) throw new Error(`invalid QA asset path: ${relativePath}`)
  return readFileSync(path, 'utf8')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/** Extract one rubric section, preferring the agent-category area for agent metrics. */
export function readRubricSection(assetsDir: string, category: string, kind: 'skill' | 'agent'): QaRubricContext {
  const path = resolveInside(assetsDir, 'quality-rubric.md')
  if (path === undefined) throw new Error('rubric path escapes QA assets')
  const size = statSync(path).size
  if (size > QA_LIMITS.rubricFileBytes) throw new Error(`rubric is ${size} bytes, exceeding the ${QA_LIMITS.rubricFileBytes}-byte limit`)
  const text = readFileSync(path, 'utf8')
  const areaStart = kind === 'agent' ? text.indexOf('## Agent Categories') : 0
  const areaEnd = kind === 'agent' ? text.length : (text.indexOf('## Agent Categories') >= 0 ? text.indexOf('## Agent Categories') : text.length)
  if (areaStart < 0) throw new Error(`rubric is missing the Agent Categories section`)
  const area = text.slice(areaStart, areaEnd)
  const heading = new RegExp(`^### \`${escapeRegExp(category)}\`[^\\n]*$`, 'mu').exec(area)
  if (heading === null || heading.index === undefined) throw new Error(`rubric has no ${kind} category section: ${category}`)
  const rest = area.slice(heading.index)
  const next = /^### /mu.exec(rest.slice(heading[0].length))
  const section = next === null ? rest : rest.slice(0, heading[0].length + next.index)
  return { path, category, section: section.trimEnd() + '\n' }
}

export function defaultQaHistory(): QaHistory {
  return { schemaVersion: 1, entries: {} }
}

export function loadQaHistory(env: QaEnvironment): QaHistory {
  return inspectQaHistory(env).history
}

const HISTORY_DIMENSIONS = ['static', 'spec', 'category'] as const
const HISTORY_VERDICTS: Readonly<Record<(typeof HISTORY_DIMENSIONS)[number], readonly string[]>> = {
  static: QA_SKILL_VERDICTS,
  spec: QA_SPEC_VERDICTS,
  category: QA_CATEGORY_VERDICTS,
}
const HISTORY_ENTRY_KEY = /^(?:skill|agent):[a-z0-9][a-z0-9-]{0,63}$/u
const HISTORY_DATE = /^\d{4}-\d{2}-\d{2}$/u

function invalidHistory(path: string, reason: string): QaHistoryInspection {
  return { status: 'invalid', path, history: defaultQaHistory(), reason }
}

/** Strictly parse history bytes. Any malformed field is rejected rather than dropped. */
export function parseQaHistoryValue(parsed: unknown, path: string): QaHistoryInspection {
  if (!isRecord(parsed)) return invalidHistory(path, 'history is not a JSON object')
  if (typeof parsed.schemaVersion === 'number' && parsed.schemaVersion !== 1) {
    return { status: 'unsupported', path, history: defaultQaHistory(), reason: `unsupported schemaVersion ${parsed.schemaVersion}` }
  }
  if (parsed.schemaVersion !== 1) return invalidHistory(path, 'schemaVersion must be 1')
  for (const key of Object.keys(parsed)) {
    if (key !== 'schemaVersion' && key !== 'entries') return invalidHistory(path, `unknown top-level field ${JSON.stringify(key)}`)
  }
  if (!isRecord(parsed.entries)) return invalidHistory(path, 'entries must be an object')
  const entries: Record<string, QaHistoryEntry> = {}
  for (const [name, value] of Object.entries(parsed.entries)) {
    if (!HISTORY_ENTRY_KEY.test(name)) return invalidHistory(path, `invalid entry key ${JSON.stringify(name)}`)
    if (!isRecord(value)) return invalidHistory(path, `entry ${name} is not an object`)
    for (const key of Object.keys(value)) {
      if (!(HISTORY_DIMENSIONS as readonly string[]).includes(key)) return invalidHistory(path, `entry ${name} has unknown field ${JSON.stringify(key)}`)
    }
    const entry: { static?: QaHistoryRecord; spec?: QaHistoryRecord; category?: QaHistoryRecord } = {}
    for (const dimension of HISTORY_DIMENSIONS) {
      const record = value[dimension]
      if (record === undefined) continue
      if (!isRecord(record)) return invalidHistory(path, `entry ${name}.${dimension} is not an object`)
      for (const key of Object.keys(record)) {
        if (key !== 'date' && key !== 'result' && key !== 'report') {
          return invalidHistory(path, `entry ${name}.${dimension} has unknown field ${JSON.stringify(key)}`)
        }
      }
      if (typeof record.date !== 'string' || !HISTORY_DATE.test(record.date)) {
        return invalidHistory(path, `entry ${name}.${dimension} has an invalid date`)
      }
      if (typeof record.result !== 'string' || !HISTORY_VERDICTS[dimension].includes(record.result)) {
        return invalidHistory(path, `entry ${name}.${dimension} has an invalid result`)
      }
      if (record.report !== undefined && (typeof record.report !== 'string' || record.report.trim().length === 0)) {
        return invalidHistory(path, `entry ${name}.${dimension} has an invalid report reference`)
      }
      entry[dimension] = {
        date: record.date,
        result: record.result,
        ...(record.report === undefined ? {} : { report: record.report }),
      }
    }
    entries[name] = entry
  }
  return { status: 'ok', path, history: { schemaVersion: 1, entries } }
}

function readHistoryFile(path: string): QaHistoryInspection {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { status: 'absent', path, history: defaultQaHistory() }
    return { status: 'unreadable', path, history: defaultQaHistory(), reason: error instanceof Error ? error.message : String(error) }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return invalidHistory(path, `invalid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  return parseQaHistoryValue(parsed, path)
}

/** Inspect workspace history, distinguishing absent from invalid, unsupported or unreadable files. */
export function inspectQaHistory(env: QaEnvironment): QaHistoryInspection {
  if (env.stateDir === undefined) return { status: 'absent', path: '', history: defaultQaHistory() }
  const path = resolveInside(env.stateDir, QA_HISTORY_FILE)
  if (path === undefined) {
    return {
      status: 'unreadable', path: resolve(env.stateDir, QA_HISTORY_FILE), history: defaultQaHistory(),
      reason: 'history path escapes .dsh/qa-state',
    }
  }
  return readHistoryFile(path)
}

/** Inspect an explicit history file, used for baselines and snapshots. */
export function inspectQaHistoryFile(path: string): QaHistoryInspection {
  return readHistoryFile(path)
}

export type { QaHistoryRecord }
