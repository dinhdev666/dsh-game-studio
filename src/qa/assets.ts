/** Packaged QA asset loading and path resolution. */

import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { QaCatalog, QaCatalogAgent, QaCatalogSkill, QaHistory, QaHistoryEntry, QaHistoryRecord, QaRubricContext, QaScope } from './types.js'

export const QA_ASSET_DIR = 'qa'
export const QA_HISTORY_DIR = '.dsh/qa-state'
export const QA_HISTORY_FILE = 'records.json'
export const QA_SKILL_VERDICTS = ['COMPLIANT', 'WARNINGS', 'NON-COMPLIANT', 'NOT ASSESSED'] as const
export const QA_SPEC_VERDICTS = ['PASS', 'PARTIAL', 'FAIL', 'NOT ASSESSED'] as const
export const QA_CATEGORY_VERDICTS = ['PASS', 'WARNINGS', 'FAIL', 'NOT ASSESSED'] as const
export const QA_SKILL_CATEGORIES = ['gate', 'review', 'authoring', 'readiness', 'pipeline', 'analysis', 'team', 'sprint', 'utility'] as const
export const QA_AGENT_CATEGORIES = ['director', 'lead', 'specialist', 'engine', 'qa', 'operations'] as const
export const QA_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const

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

/** Resolve a catalog-relative path without allowing absolute or parent escapes. */
export function resolveInside(root: string, relativePath: string): string | undefined {
  if (relativePath.length === 0 || isAbsolute(relativePath)) return undefined
  const candidate = resolve(root, relativePath)
  const rel = relative(root, candidate)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined
  return candidate
}

export function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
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
    if (!isRecord(item) || !nonEmpty(item.name) || !nonEmpty(item.spec) || !nonEmpty(item.category) || !nonEmpty(item.priority)) return undefined
    if (!QA_PRIORITIES.includes(item.priority as (typeof QA_PRIORITIES)[number])) return undefined
    result.push({ name: item.name, spec: item.spec, category: item.category, priority: item.priority as QaCatalogSkill['priority'] })
  }
  return result
}

function catalogAgents(value: unknown): QaCatalogAgent[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result: QaCatalogAgent[] = []
  for (const item of value) {
    if (!isRecord(item) || !nonEmpty(item.name) || !nonEmpty(item.spec) || !nonEmpty(item.category)) return undefined
    result.push({ name: item.name, spec: item.spec, category: item.category })
  }
  return result
}

/** Read and structurally validate the packaged catalog. */
export function loadQaCatalog(assetsDir: string): QaCatalog {
  const path = resolve(assetsDir, 'catalog.json')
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
  const path = resolve(assetsDir, 'quality-rubric.md')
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
  if (env.stateDir === undefined) return defaultQaHistory()
  const path = resolve(env.stateDir, QA_HISTORY_FILE)
  if (!existsSync(path)) return defaultQaHistory()
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return defaultQaHistory()
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !isRecord(parsed.entries)) return defaultQaHistory()
  const entries: Record<string, QaHistoryEntry> = {}
  for (const [name, value] of Object.entries(parsed.entries)) {
    if (!isRecord(value)) continue
    const entry: { static?: QaHistoryRecord; spec?: QaHistoryRecord; category?: QaHistoryRecord } = {}
    for (const dimension of ['static', 'spec', 'category'] as const) {
      const record = value[dimension]
      if (isRecord(record) && nonEmpty(record.date) && nonEmpty(record.result)) {
        entry[dimension] = {
          date: record.date,
          result: record.result,
          ...(nonEmpty(record.report) ? { report: record.report } : {}),
        }
      }
    }
    entries[name] = entry
  }
  return { schemaVersion: 1, entries }
}

export type { QaHistoryRecord }
