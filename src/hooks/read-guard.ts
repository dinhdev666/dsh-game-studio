/**
 * Native read guard for large design documents.
 *
 * A whole-file read of a watched document above the configured size bar is
 * refused before dispatch and replaced with a bounded heading index, so the
 * next call can read the section it needs. Ranged reads always pass.
 */

import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { StudioProjectConfig } from '../config/studio-config.js'
import { scalarAt } from '../config/yaml.js'
import { cachedStudioConfig, preferenceSources } from './config-cache.js'
import { asRecord, nonEmptyString, relativeToWorkspace, type StudioWorkspace } from './workspace.js'

export const READ_GUARD_DEFAULT_KB = 40
export const READ_GUARD_MAX_HEADINGS = 40

const UNWATCHED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.pdf', '.ipynb'] as const

export interface ReadGuardSettings {
  readonly enabled: boolean
  readonly thresholdBytes: number
}

export interface ReadGuardRefusal {
  readonly relativePath: string
  readonly bytes: number
  readonly thresholdBytes: number
  readonly reason: string
}

/** Resolve features.read_guard and features.read_guard_kb with local -> project -> default precedence. */
export function readGuardSettings(root: string): ReadGuardSettings {
  let config: StudioProjectConfig
  try {
    config = cachedStudioConfig(root)
  } catch {
    return { enabled: true, thresholdBytes: READ_GUARD_DEFAULT_KB * 1024 }
  }
  let enabled = true
  for (const source of preferenceSources(config)) {
    if (source?.exists !== true) continue
    const raw = scalarAt(source.data, 'features.read_guard')
    if (raw === 'on' || raw === 'true') {
      enabled = true
      break
    }
    if (raw === 'off' || raw === 'false') {
      enabled = false
      break
    }
  }
  let thresholdBytes = READ_GUARD_DEFAULT_KB * 1024
  for (const source of preferenceSources(config)) {
    if (source?.exists !== true) continue
    const raw = scalarAt(source.data, 'features.read_guard_kb')
    if (raw === undefined) continue
    if (/^[0-9]+$/u.test(raw) && Number(raw) > 0) thresholdBytes = Number(raw) * 1024
    // The first file that sets the key decides it, even when its value is invalid.
    break
  }
  return { enabled, thresholdBytes }
}

/** True for the three watched document roots; images, PDFs and notebooks are excluded. */
export function isWatchedDesignPath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/gu, '/').replace(/^\.\//u, '').toLowerCase()
  if (!(normalized.startsWith('design/') || normalized.startsWith('docs/architecture/') || normalized.startsWith('production/session-state/'))) return false
  return !UNWATCHED_EXTENSIONS.some((extension) => normalized.endsWith(extension))
}

/** Return markdown headings with 1-based line numbers, skipping fenced code blocks. */
export function markdownHeadings(text: string): Array<{ readonly line: number; readonly heading: string }> {
  const headings: Array<{ readonly line: number; readonly heading: string }> = []
  let fenceChar: string | undefined
  let fenceLength = 0
  const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u)
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? ''
    let leadingSpaces = 0
    while (leadingSpaces < 3 && raw[leadingSpaces] === ' ') leadingSpaces += 1
    const line = raw.slice(leadingSpaces)
    const run = (char: string): number => {
      let count = 0
      while (line[count] === char) count += 1
      return count
    }
    if (fenceChar !== undefined) {
      const count = run(fenceChar)
      if (count >= fenceLength && line.slice(count).trim().length === 0) {
        fenceChar = undefined
        fenceLength = 0
      }
      continue
    }
    const first = line[0]
    if (first === '`' || first === '~') {
      const count = run(first)
      if (count >= 3) {
        fenceChar = first
        fenceLength = count
        continue
      }
    }
    if (/^#+[ \t]/u.test(line)) headings.push({ line: index + 1, heading: raw.replace(/\r$/u, '') })
  }
  return headings
}

function readArguments(args: unknown): { readonly path?: string; readonly bounded: boolean } {
  const record = asRecord(args)
  if (record === undefined) return { bounded: false }
  const path = nonEmptyString(record.file_path) ?? nonEmptyString(record.path)
  const hasOffset = record.offset !== undefined && record.offset !== null && record.offset !== ''
  const hasLimit = record.limit !== undefined && record.limit !== null && record.limit !== ''
  return {
    ...(path === undefined ? {} : { path }),
    bounded: hasOffset || hasLimit,
  }
}

/** Inspect a pending `read` call; return a refusal only when the whole read should be refused. */
export function checkReadGuard(workspace: StudioWorkspace, args: unknown): ReadGuardRefusal | undefined {
  const request = readArguments(args)
  if (request.path === undefined || request.bounded) return undefined
  const settings = readGuardSettings(workspace.root)
  if (!settings.enabled) return undefined
  const absolute = resolve(workspace.root, request.path)
  const relativePath = relativeToWorkspace(workspace, absolute)
  if (relativePath === undefined || relativePath.length === 0 || !isWatchedDesignPath(relativePath)) return undefined
  let bytes: number
  let text: string
  try {
    const stat = statSync(absolute)
    if (!stat.isFile()) return undefined
    bytes = stat.size
    if (bytes <= settings.thresholdBytes) return undefined
    // Read only after the size test; the refusal lists headings rather than content.
    text = readFileSync(absolute, 'utf8')
  } catch {
    return undefined
  }
  const allHeadings = markdownHeadings(text)
  const shown = allHeadings.slice(0, READ_GUARD_MAX_HEADINGS)
  const kb = Math.floor((bytes + 1023) / 1024)
  const bar = Math.floor(settings.thresholdBytes / 1024)
  const headingLines: string[] = []
  if (shown.length === 0) headingLines.push('  (no markdown headings: read it in ranges of a few hundred lines)')
  for (const entry of shown) headingLines.push(`${String(entry.line).padStart(5, ' ')}  ${entry.heading}`)
  if (allHeadings.length > READ_GUARD_MAX_HEADINGS) {
    headingLines.push(`  ... and ${allHeadings.length - READ_GUARD_MAX_HEADINGS} more: find them with the grep tool (pattern \`^#\`, content mode) on ${relativePath}, then read that range with offset and limit`)
  }
  const reason = [
    `Read refused: ${relativePath} is ${kb} KB, over the ${bar} KB bar for reading a design doc whole (features.read_guard_kb). Read it by section instead: find the heading you need below, then read with offset at its line and a limit that stops at the next heading.`,
    ...headingLines,
    'If the task needs the whole doc, read it in ranges and say why. The guard is a project setting, features.read_guard (on or off).',
  ].join('\n')
  return { relativePath, bytes, thresholdBytes: settings.thresholdBytes, reason }
}
