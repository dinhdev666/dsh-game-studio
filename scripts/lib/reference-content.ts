/**
 * Shared helpers for adapting reference skill catalogs to DSH.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { posix } from 'node:path'
import { walkFiles } from './fs-tree.js'

export interface ReferenceOutFile {
  readonly path: string
  readonly content: Buffer
  readonly mode: number
  readonly source: string | null
  readonly kind: string
  readonly origin: 'upstream' | 'generated' | 'adapted'
}

export function normalizeReferenceText(text: string): string {
  let out = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
  if (!out.endsWith('\n')) out += '\n'
  return out
}

export interface ParsedFrontmatter {
  readonly fields: ReadonlyMap<string, string>
  readonly body: string
}

/** Parse the small YAML frontmatter subset used by reference skills. */
export function parseReferenceFrontmatter(raw: string): ParsedFrontmatter {
  const normalized = raw.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
  if (!normalized.startsWith('---\n')) return { fields: new Map(), body: normalized }
  const lines = normalized.split('\n')
  let close = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === '---') { close = index; break }
  }
  if (close < 0) return { fields: new Map(), body: normalized }
  const fields = new Map<string, string>()
  let index = 1
  while (index < close) {
    const line = lines[index] ?? ''
    index += 1
    const match = /^([A-Za-z][\w-]*):[ \t]*(.*)$/u.exec(line)
    if (match === null) continue
    const key = match[1] ?? ''
    const rawValue = (match[2] ?? '').trim()
    if (rawValue === '>' || rawValue === '>-' || rawValue === '>+' || rawValue === '|' || rawValue === '|-' || rawValue === '|+') {
      const style = rawValue[0] === '|' ? 'literal' : 'folded'
      const chomp = rawValue.endsWith('-') ? 'strip' : rawValue.endsWith('+') ? 'keep' : 'clip'
      const collected: string[] = []
      while (index < close) {
        const next = lines[index] ?? ''
        if (next.length > 0 && !/^[ \t]/u.test(next)) break
        collected.push(next.replace(/^[ \t]+/u, ''))
        index += 1
      }
      // Drop trailing empty lines, then apply chomping.
      while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop()
      let value = ''
      if (style === 'literal') {
        value = collected.join('\n')
      } else {
        const paragraphs: string[] = []
        let current: string[] = []
        for (const line of collected) {
          if (line === '') {
            if (current.length > 0) { paragraphs.push(current.join(' ')); current = [] }
            paragraphs.push('')
          } else {
            current.push(line.trim())
          }
        }
        if (current.length > 0) paragraphs.push(current.join(' '))
        value = paragraphs.join('\n').replace(/\n{3,}/gu, '\n\n').trim()
      }
      if (chomp === 'keep') value += '\n'
      else if (chomp === 'clip') value += collected.length > 0 ? '\n' : ''
      fields.set(key, value.trim())
      continue
    }
    let value = rawValue
    const quote = value.startsWith('"') ? '"' : value.startsWith("'") ? "'" : undefined
    if (quote !== undefined) {
      const closed = (text: string): boolean => {
        for (let i = 1; i < text.length; i += 1) {
          if (quote === '"' && text[i] === '\\') { i += 1; continue }
          if (text[i] === quote) return true
        }
        return false
      }
      while (!closed(value) && index < close) {
        value += ' ' + (lines[index] ?? '').trim()
        index += 1
      }
      if (quote === '"') value = value.slice(1, closed(value) ? -1 : undefined)
      else value = value.slice(1, closed(value) ? -1 : undefined).replaceAll("''", "'")
      fields.set(key, value.trim())
      continue
    }
    fields.set(key, value.replace(/[ \t]+#.*$/u, '').trim())
  }
  return { fields, body: lines.slice(close + 1).join('\n') }
}

export function renderReferenceSkill(fields: ReadonlyMap<string, string>, body: string, nameOverride?: string): string {
  const name = nameOverride ?? fields.get('name')
  const description = fields.get('description')
  if (name === undefined || name.length === 0) throw new Error('reference skill frontmatter needs name')
  if (description === undefined || description.length === 0) throw new Error('reference skill frontmatter needs description')
  const whenToUse = fields.get('whenToUse')
  const lines = ['---', `name: ${name}`, `description: ${JSON.stringify(description)}`]
  if (whenToUse !== undefined && whenToUse.length > 0) lines.push(`whenToUse: ${JSON.stringify(whenToUse)}`)
  if (fields.get('user-invocable') !== undefined) lines.push(`user-invocable: ${fields.get('user-invocable')}`)
  if (fields.get('disable-model-invocation') !== undefined) lines.push(`disable-model-invocation: ${fields.get('disable-model-invocation')}`)
  lines.push('---')
  return `${lines.join('\n')}\n${body.replace(/^\n+/u, '')}`
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * Make bundled helper invocations explicit from a project root while leaving
 * relative Markdown links intact.
 */
export function rewriteBundledScriptPaths(
  text: string,
  skillName: string,
  scripts: readonly string[],
  allScripts: ReadonlyMap<string, string> = new Map(scripts.map((script) => [script, skillName])),
): string {
  const protectedLinks: string[] = []
  let out = text.replace(/\]\((?:[^()]|\([^()]*\))*\)/gu, (match) => {
    const token = `\u0000LINK${protectedLinks.length}\u0000`
    protectedLinks.push(match)
    return token
  })
  const owners = new Map(allScripts)
  for (const script of scripts) if (!owners.has(script)) owners.set(script, skillName)
  for (const [script, owner] of [...owners.entries()].sort((a, b) => b[0].length - a[0].length)) {
    const rel = escapeRegExp(script)
    const ownerPattern = escapeRegExp(owner)
    out = out.replace(
      new RegExp(`(?<!\\.dsh\\/skills\\/[a-z0-9-]+\\/)(?:\\.\\.\\/)+${ownerPattern}\\/scripts\\/${rel}`, 'gu'),
      `.dsh/skills/${owner}/scripts/${script}`,
    )
    const pattern = new RegExp(`(?<!\\.dsh\\/skills\\/[a-z0-9-]+\\/)(?:\\.\\/)?scripts\\/${rel}`, 'gu')
    out = out.replace(pattern, `.dsh/skills/${owner}/scripts/${script}`)
  }
  out = out.replace(/\u0000LINK(\d+)\u0000/gu, (_m, index: string) => protectedLinks[Number(index)] ?? '')
  return out
}

export function rewriteReferenceDshTokens(text: string): string {
  let out = text
  out = out.replace(/CLAUDE\.md/gu, 'AGENTS.md')
  out = out.replace(/\.claude\//gu, '.dsh/')
  out = out.replace(/Claude Code/gu, 'DSH')
  out = out.replace(/\bAskUserQuestion\b/gu, 'ask_user_question')
  out = out.replace(/\bTodoWrite\b/gu, 'todo_write')
  out = out.replace(/\bWebSearch\b/gu, 'web_search')
  out = out.replace(/\bWebFetch\b/gu, 'web_fetch')
  out = out.replace(/\bClaude\b/gu, 'DSH')
  return out
}

/**
 * Turn Markdown links to files that are not part of the generated pack into
 * plain labels. Upstream reference docs link to their own repo, tests, or
 * templates that are intentionally not shipped; broken local links would make
 * the generated pack invalid when copied into a DSH workspace.
 */
export function neutralizeUnresolvedLinks(text: string, filePath: string, existingPaths: ReadonlySet<string>): string {
  const segments = text.split(/(```[\s\S]*?```)/gu)
  return segments.map((segment) => {
    if (segment.startsWith('```')) return segment
    return segment.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/gu, (whole, label: string, raw: string) => {
      if (raw.length === 0 || raw.startsWith('#') || raw.startsWith('/')) return whole
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(raw)) return whole
      if (/[<>{}*$]/u.test(raw)) return whole
      let decoded = raw.split('#')[0]?.split('?')[0] ?? ''
      try { decoded = decodeURIComponent(decoded) } catch { /* keep raw */ }
      if (decoded.length === 0) return whole
      const resolved = posix.normalize(posix.join(posix.dirname(filePath), decoded)).replace(/\/+$/u, '')
      if (resolved === '..' || resolved.startsWith('../') || resolved.startsWith('/')) return label
      if (existingPaths.has(resolved)) return whole
      for (const path of existingPaths) if (path.startsWith(`${resolved}/`)) return whole
      return label
    })
  }).join('')
}

export function copyReferenceTree(sourceRoot: string, sourceRelDir: string, targetRelDir: string, sourcePrefix: string, kind: string, options: { skip?: (rel: string) => boolean } = {}): ReferenceOutFile[] {
  const root = join(sourceRoot, ...sourceRelDir.split('/'))
  const out: ReferenceOutFile[] = []
  for (const rel of walkFiles(root)) {
    if (options.skip?.(rel) === true) continue
    const sourcePath = join(root, ...rel.split('/'))
    const data = readFileSync(sourcePath)
    const executable = (data.length > 0)
    out.push({
      path: `${targetRelDir}/${rel}`,
      content: data,
      mode: /\\.(?:mjs|js|sh)$/u.test(rel) || executable && rel.startsWith('scripts/') ? 0o755 : 0o644,
      source: `${sourcePrefix}/${sourceRelDir}/${rel}`,
      kind,
      origin: 'upstream',
    })
  }
  return out
}
