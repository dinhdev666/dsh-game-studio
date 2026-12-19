/**
 * Path-scoped studio rules for DSH.
 *
 * Rules live in `<project>/.dsh/rules/*.md`. Their YAML frontmatter lists
 * `paths:` globs; the markdown body is attached to model-visible tool results
 * after an edit touches a matching project file.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { StudioWorkspace } from './workspace.js'
import { STUDIO_RULES_RELATIVE } from './workspace.js'

export const RULE_ADVISORY_TAG = 'game-studio-rule-advisory'

export interface StudioRule {
  readonly name: string
  readonly relPath: string
  readonly patterns: readonly string[]
  readonly body: string
}

export interface RuleMatch {
  readonly rule: StudioRule
  readonly files: readonly string[]
}

interface ParsedRule {
  readonly patterns: readonly string[]
  readonly body: string
}

interface CompiledRule {
  readonly rule: StudioRule
  readonly matchers: readonly RegExp[]
}

function stripInlineComment(value: string): string {
  let quote: '"' | "'" | undefined
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (quote === '"') {
      if (char === '\\') index += 1
      else if (char === '"') quote = undefined
      continue
    }
    if (quote === "'") {
      if (char === "'" && value[index + 1] === "'") index += 1
      else if (char === "'") quote = undefined
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '#' && (index === 0 || /\s/.test(value[index - 1] ?? ''))) {
      return value.slice(0, index).trimEnd()
    }
  }
  return value.trimEnd()
}

function decodeYamlScalar(raw: string): string {
  const value = stripInlineComment(raw.trim()).trim()
  if (value.startsWith('"')) {
    let result = ''
    for (let index = 1; index < value.length; index += 1) {
      const char = value[index]
      if (char === '"') break
      if (char !== '\\') {
        result += char
        continue
      }
      const next = value[index + 1]
      index += 1
      if (next === undefined) break
      if (next === 'n') result += '\n'
      else if (next === 'r') result += '\r'
      else if (next === 't') result += '\t'
      else result += next
    }
    return result
  }
  if (value.startsWith("'")) {
    let result = ''
    for (let index = 1; index < value.length; index += 1) {
      const char = value[index]
      if (char === "'") {
        if (value[index + 1] === "'") {
          result += "'"
          index += 1
          continue
        }
        break
      }
      result += char
    }
    return result
  }
  return value.trim()
}

function splitFlowList(raw: string): string[] {
  const items: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index] ?? ''
    if (quote === '"') {
      current += char
      if (char === '\\' && index + 1 < raw.length) {
        current += raw[index + 1] ?? ''
        index += 1
      } else if (char === '"') quote = undefined
      continue
    }
    if (quote === "'") {
      current += char
      if (char === "'" && raw[index + 1] === "'") {
        current += "'"
        index += 1
      } else if (char === "'") quote = undefined
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === ',') {
      if (current.trim().length > 0) items.push(decodeYamlScalar(current))
      current = ''
      continue
    }
    current += char
  }
  if (current.trim().length > 0) items.push(decodeYamlScalar(current))
  return items
}

/** Read the `paths:` frontmatter field from one rule document. */
export function parseRuleDocument(text: string): ParsedRule | undefined {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---\n')) return undefined
  const lines = normalized.split('\n')
  let closing = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === '---') {
      closing = index
      break
    }
  }
  if (closing < 0) return undefined
  const frontmatter = lines.slice(1, closing)
  const body = lines.slice(closing + 1).join('\n').trim()
  for (let index = 0; index < frontmatter.length; index += 1) {
    const line = frontmatter[index] ?? ''
    const match = /^paths\s*:\s*(.*)$/.exec(line)
    if (match === null) continue
    let raw = stripInlineComment((match[1] ?? '').trim()).trim()
    const patterns: string[] = []
    if (raw.startsWith('[')) {
      let flow = raw
      while (!flow.includes(']') && index + 1 < frontmatter.length) {
        index += 1
        flow += ` ${(frontmatter[index] ?? '').trim()}`
      }
      const close = flow.lastIndexOf(']')
      if (close > 0) flow = flow.slice(1, close)
      patterns.push(...splitFlowList(flow).filter(pattern => pattern.length > 0))
    } else if (raw.length > 0) {
      const scalar = decodeYamlScalar(raw)
      if (scalar.length > 0) patterns.push(scalar)
    } else {
      for (let listIndex = index + 1; listIndex < frontmatter.length; listIndex += 1) {
        const itemLine = frontmatter[listIndex] ?? ''
        const trimmed = itemLine.trim()
        if (trimmed.length === 0 || trimmed.startsWith('#')) continue
        if (/^[ \t]*-[ \t]+/.test(itemLine) || trimmed === '-') {
          raw = trimmed.replace(/^-[ \t]*/, '')
          const item = decodeYamlScalar(raw)
          if (item.length > 0) patterns.push(item)
          index = listIndex
          continue
        }
        if (!/^[ \t]/.test(itemLine)) break
        if (trimmed.length > 0) break
      }
    }
    return { patterns: [...new Set(patterns)], body }
  }
  return undefined
}

/** Expand simple and nested `{a,b}` alternatives. */
export function expandBraces(pattern: string): string[] {
  let open = -1
  let escaped = false
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === '\\') {
      escaped = true
      continue
    }
    if (char === '{') {
      open = index
      break
    }
  }
  if (open < 0) return [pattern]
  let depth = 0
  let close = -1
  const commas: number[] = []
  for (let index = open; index < pattern.length; index += 1) {
    const char = pattern[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        close = index
        break
      }
    } else if (char === ',' && depth === 1) {
      commas.push(index)
    }
  }
  if (close < 0) return [pattern]
  const prefix = pattern.slice(0, open)
  const suffix = pattern.slice(close + 1)
  if (commas.length === 0) {
    const inner = pattern.slice(open + 1, close)
    return expandBraces(`${prefix}${inner}${suffix}`)
  }
  const alternatives: string[] = []
  let start = open + 1
  for (const comma of [...commas, close]) {
    alternatives.push(pattern.slice(start, comma))
    start = comma + 1
  }
  const expanded: string[] = []
  for (const alternative of alternatives) {
    for (const tail of expandBraces(`${alternative}${suffix}`)) {
      expanded.push(`${prefix}${tail}`)
    }
  }
  return expanded
}

function escapeRegex(char: string): string {
  return /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char
}

function globBodyToRegex(pattern: string): string {
  let result = ''
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? ''
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        while (pattern[index + 1] === '*') index += 1
        if (pattern[index + 1] === '/') {
          index += 1
          result += '(?:.*/)?'
        } else {
          result += '.*'
        }
      } else {
        result += '[^/]*'
      }
      continue
    }
    if (char === '?') {
      result += '[^/]'
      continue
    }
    if (char === '[') {
      const close = pattern.indexOf(']', index + 1)
      if (close > index + 1) {
        let content = pattern.slice(index + 1, close)
        if (content.startsWith('!')) content = `^${content.slice(1)}`
        result += `[${content.replace(/\\/g, '\\\\')}]`
        index = close
        continue
      }
    }
    if (char === '\\') {
      const next = pattern[index + 1]
      if (next !== undefined) {
        result += escapeRegex(next)
        index += 1
        continue
      }
    }
    result += escapeRegex(char)
  }
  return result
}

/** Compile one path glob into an anchored, case-sensitive regular expression. */
export function compileRuleGlob(glob: string): RegExp {
  const normalized = glob.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  const alternatives = expandBraces(normalized).map(pattern => globBodyToRegex(pattern))
  return new RegExp(`^(?:${alternatives.join('|')})$`, 'u')
}

/** Test a project-relative POSIX path against one `paths:` glob. */
export function matchesRuleGlob(pattern: string, relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  return compileRuleGlob(pattern).test(normalized)
}

function loadCompiledRules(workspace: StudioWorkspace): CompiledRule[] {
  const directory = join(workspace.root, STUDIO_RULES_RELATIVE)
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const compiled: CompiledRule[] = []
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    try {
      const text = readFileSync(join(directory, entry.name), 'utf8')
      const parsed = parseRuleDocument(text)
      if (parsed === undefined || parsed.patterns.length === 0) continue
      const relPath = `${STUDIO_RULES_RELATIVE}/${entry.name}`
      compiled.push({
        rule: { name: entry.name, relPath, patterns: parsed.patterns, body: parsed.body },
        matchers: parsed.patterns.map(compileRuleGlob),
      })
    } catch {
      // An unreadable rule must not break the edit that triggered the check.
    }
  }
  return compiled
}

/** Return matching rules with each rule listed once and its matched files deduplicated. */
export function matchStudioRules(workspace: StudioWorkspace, changedRelativePaths: readonly string[]): RuleMatch[] {
  const changed = [...new Set(changedRelativePaths.map(path => path.replace(/\\/g, '/').replace(/^\.\//, '')))]
    .filter(path => path.length > 0)
  if (changed.length === 0) return []
  const matches: RuleMatch[] = []
  for (const compiled of loadCompiledRules(workspace)) {
    const files = changed.filter(path => compiled.matchers.some(matcher => matcher.test(path)))
    if (files.length > 0) matches.push({ rule: compiled.rule, files: [...new Set(files)] })
  }
  return matches
}

export function formatRuleAdvisory(matches: readonly RuleMatch[]): string {
  if (matches.length === 0) return ''
  const lines: string[] = [
    '',
    `<${RULE_ADVISORY_TAG}>`,
    'DSH Game Studio path-scoped rules matched files changed by this call. Apply them as you continue.',
  ]
  for (const match of matches) {
    lines.push('', `Rule: ${match.rule.relPath}`, `Changed files: ${match.files.join(', ')}`)
    if (match.rule.body.length > 0) lines.push(match.rule.body)
  }
  lines.push(`</${RULE_ADVISORY_TAG}>`)
  return lines.join('\n')
}
