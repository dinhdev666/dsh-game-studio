/** Target discovery and document parsing for skills and role cards. */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { isInside, toPosix } from './assets.js'
import type { QaScope } from './types.js'

export interface TargetFile {
  readonly path: string
  readonly relativePath: string
  readonly content: string
}

export interface SkillTarget {
  readonly name: string
  readonly skillPath: string
  readonly references: readonly TargetFile[]
}

export interface AgentTarget {
  readonly name: string
  readonly path: string
}

export interface Frontmatter {
  readonly present: boolean
  readonly closed: boolean
  readonly body: string
  readonly bodyStartLine: number
  readonly keys: ReadonlyMap<string, string>
  readonly duplicateKeys: readonly string[]
  readonly invalidLines: readonly number[]
}

function unquote(raw: string): string {
  const value = raw.trim()
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1)
  }
  return value
}

/** Parse top-level frontmatter fields; nested metadata is intentionally opaque. */
export function parseFrontmatter(text: string): Frontmatter {
  const lines = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n').split('\n')
  if (lines[0] !== '---') {
    return { present: false, closed: false, body: lines.join('\n'), bodyStartLine: 1, keys: new Map(), duplicateKeys: [], invalidLines: [] }
  }
  let close = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === '---') { close = index; break }
  }
  if (close < 0) {
    return { present: true, closed: false, body: '', bodyStartLine: lines.length + 1, keys: new Map(), duplicateKeys: [], invalidLines: [] }
  }
  const keys = new Map<string, string>()
  const duplicates: string[] = []
  const invalid: number[] = []
  for (let index = 1; index < close; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() === '' || line.trimStart().startsWith('#') || /^[ \t]/u.test(line) || line.startsWith('- ')) continue
    const colon = line.indexOf(':')
    if (colon <= 0) { invalid.push(index + 1); continue }
    const key = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim()
    if (!/^[A-Za-z0-9_-]+$/u.test(key)) { invalid.push(index + 1); continue }
    if (keys.has(key)) duplicates.push(key)
    keys.set(key, value)
  }
  const body = lines.slice(close + 1).join('\n')
  return { present: true, closed: true, body, bodyStartLine: close + 2, keys, duplicateKeys: duplicates, invalidLines: invalid }
}

export function frontmatterValue(frontmatter: Frontmatter, key: string): string | undefined {
  const value = frontmatter.keys.get(key)
  return value === undefined ? undefined : unquote(value)
}

/** Resolve one skill, including every regular file under references/. */
export function readSkillTarget(skillsDir: string, name: string): SkillTarget | undefined {
  const skillDir = resolve(skillsDir, name)
  const skillPath = join(skillDir, 'SKILL.md')
  if (!isInside(skillsDir, skillDir) || !existsSync(skillPath) || !statSync(skillPath).isFile()) return undefined
  const references: TargetFile[] = []
  const referencesDir = join(skillDir, 'references')
  const walk = (directory: string): void => {
    let entries
    try { entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) } catch { return }
    for (const entry of entries) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        let content: string
        try { content = readFileSync(full, 'utf8') } catch { continue }
        references.push({ path: full, relativePath: toPosix(relative(skillDir, full)), content })
      }
    }
  }
  if (existsSync(referencesDir)) walk(referencesDir)
  return { name, skillPath, references }
}

export function readAgentTarget(agentsDir: string, name: string): AgentTarget | undefined {
  const path = resolve(agentsDir, `${name}.md`)
  if (!isInside(agentsDir, path) || !existsSync(path) || !statSync(path).isFile()) return undefined
  return { name, path }
}

export function listSkillNames(skillsDir: string): string[] {
  if (!existsSync(skillsDir)) return []
  try {
    return readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(skillsDir, entry.name, 'SKILL.md')))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  } catch { return [] }
}

/** Every folder under skills/, including a broken folder with no readable SKILL.md. */
export function listSkillDirectoryNames(skillsDir: string): string[] {
  if (!existsSync(skillsDir)) return []
  try {
    return readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  } catch { return [] }
}

export function listAgentNames(agentsDir: string): string[] {
  if (!existsSync(agentsDir)) return []
  try {
    return readdirSync(agentsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
      .map((entry) => basename(entry.name, '.md'))
      .sort((a, b) => a.localeCompare(b))
  } catch { return [] }
}

export function targetRootLabel(scope: QaScope): string {
  return scope === 'workspace' ? '.dsh' : 'studio'
}
