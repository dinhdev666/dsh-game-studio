/**
 * Offline validation for the adapted awesome-gamedev-agent-skills trigger
 * evaluation set. This checks coverage and shape without calling a model.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type TriggerKind = 'should' | 'near-miss' | 'combo' | 'none'

export interface TriggerPrompt {
  readonly id: string
  readonly prompt: string
  readonly expected: readonly string[]
  readonly kind: TriggerKind
  readonly notes: string
}

export interface TriggerValidationReport {
  readonly ok: boolean
  readonly file: string
  readonly total: number
  readonly skills: number
  readonly counts: Readonly<Record<TriggerKind, number>>
  readonly issues: readonly string[]
}

const KINDS: readonly TriggerKind[] = ['should', 'near-miss', 'combo', 'none']

export function validateTriggerEvals(root: string, layout: 'studio' | 'dsh' = 'studio'): TriggerValidationReport {
  const base = join(root, layout === 'dsh' ? '.dsh' : 'studio')
  const file = join(base, 'awesome', 'triggers.json')
  const skillsRoot = join(base, 'skills')
  const catalogFile = join(base, 'awesome', 'catalog.json')
  const empty = { should: 0, 'near-miss': 0, combo: 0, none: 0 }
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    return { ok: false, file, total: 0, skills: 0, counts: empty, issues: [`cannot read triggers: ${error instanceof Error ? error.message : String(error)}`] }
  }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch (error) {
    return { ok: false, file, total: 0, skills: 0, counts: empty, issues: [`invalid JSON: ${error instanceof Error ? error.message : String(error)}`] }
  }
  if (!Array.isArray(parsed)) return { ok: false, file, total: 0, skills: 0, counts: empty, issues: ['triggers.json must be an array'] }
  const issues: string[] = []
  const counts = { should: 0, 'near-miss': 0, combo: 0, none: 0 }
  const ids = new Set<string>()
  const expectedSkills = new Set<string>()
  const shouldBySkill = new Map<string, number>()
  const nearBySkill = new Map<string, number>()
  for (const [index, entry] of parsed.entries()) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) { issues.push(`entry ${index} must be an object`); continue }
    const record = entry as Record<string, unknown>
    if (typeof record.id !== 'string' || record.id.length === 0) issues.push(`entry ${index} missing id`)
    else if (ids.has(record.id)) issues.push(`duplicate trigger id ${record.id}`)
    else ids.add(record.id)
    if (typeof record.prompt !== 'string' || record.prompt.trim().length === 0) issues.push(`entry ${index} missing prompt`)
    if (record.notes !== undefined && typeof record.notes !== 'string') issues.push(`entry ${index} notes must be a string`)
    if (typeof record.kind !== 'string' || !KINDS.includes(record.kind as TriggerKind)) { issues.push(`entry ${index} has invalid kind`); continue }
    const kind = record.kind as TriggerKind
    counts[kind] += 1
    if (!Array.isArray(record.expected) || record.expected.some((name) => typeof name !== 'string')) { issues.push(`entry ${index} expected must be a string array`); continue }
    if (record.expected.length === 0 && kind !== 'none' && kind !== 'near-miss') issues.push(`entry ${index} has no expected skill`)
    for (const name of record.expected as string[]) expectedSkills.add(name)
    if (typeof record.id === 'string') {
      const prefix = record.id.split('.')[0] ?? ''
      if (kind === 'should') shouldBySkill.set(prefix, (shouldBySkill.get(prefix) ?? 0) + 1)
      if (kind === 'near-miss') nearBySkill.set(prefix, (nearBySkill.get(prefix) ?? 0) + 1)
    }
  }
  let catalogSkills: string[] = []
  try {
    const catalog = JSON.parse(readFileSync(catalogFile, 'utf8')) as { skills?: Array<{ name?: unknown }> }
    catalogSkills = (catalog.skills ?? []).map((entry) => entry.name).filter((name): name is string => typeof name === 'string' && name !== 'router')
  } catch {
    issues.push('cannot read awesome/catalog.json for skill coverage')
  }
  for (const skill of [...expectedSkills, ...catalogSkills]) {
    if (!existsSync(join(skillsRoot, skill, 'SKILL.md'))) issues.push(`trigger references unknown skill ${skill}`)
  }
  for (const skill of catalogSkills) {
    const should = shouldBySkill.get(skill) ?? 0
    const near = nearBySkill.get(skill) ?? 0
    if (should < 3) issues.push(`skill ${skill} has ${should} should prompts (need 3)`)
    if (near < 1) issues.push(`skill ${skill} has no near-miss prompt`)
  }
  return { ok: issues.length === 0, file, total: parsed.length, skills: catalogSkills.length, counts, issues }
}
