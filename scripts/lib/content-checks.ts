/**
 * Pure checks for generated Markdown links and references to files that the
 * DSH Game Studio package does not ship at a project's root.
 */

import { posix } from 'node:path'

export const UNSHIPPED_ROOT_FILES = ['UPGRADING.md'] as const

export interface RelativeLinkIssue {
  readonly file: string
  readonly target: string
}

export function stripFencedCode(text: string): string {
  return text.replace(/```[\s\S]*?```/gu, '')
}

function decodeTarget(target: string): string {
  try {
    return decodeURIComponent(target)
  } catch {
    return target
  }
}

/**
 * Find local Markdown links that do not resolve to a file in `files`, keyed by
 * root-relative POSIX path. External URLs, anchors, absolute paths and
 * placeholder templates are ignored.
 */
export function findBrokenRelativeLinks(files: ReadonlyMap<string, string>): RelativeLinkIssue[] {
  const paths = new Set(files.keys())
  const directories = new Set<string>()
  for (const path of paths) {
    let current = posix.dirname(path)
    while (current !== '.' && current !== '' && !directories.has(current)) {
      directories.add(current)
      current = posix.dirname(current)
    }
  }
  const issues: RelativeLinkIssue[] = []
  for (const [file, text] of [...files].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))) {
    const body = stripFencedCode(text)
    for (const match of body.matchAll(/\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/gu)) {
      const raw = match[1] ?? ''
      if (raw.length === 0 || raw.startsWith('#') || raw.startsWith('/')) continue
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(raw)) continue
      if (/[<>{}*$]/u.test(raw)) continue
      const withoutFragment = decodeTarget(raw.split('#')[0] ?? '').split('?')[0] ?? ''
      if (withoutFragment.length === 0) continue
      const resolved = posix.normalize(posix.join(posix.dirname(file), withoutFragment)).replace(/\/+$/u, '')
      if (resolved === '..' || resolved.startsWith('../') || resolved.startsWith('/')) {
        issues.push({ file, target: raw })
        continue
      }
      if (!paths.has(resolved) && !directories.has(resolved)) issues.push({ file, target: raw })
    }
  }
  return issues
}

/** Return every reference to a root-level guide that the package does not ship. */
export function findUnshippedRootReferences(text: string): string[] {
  const found: string[] = []
  for (const name of UNSHIPPED_ROOT_FILES) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const pattern = new RegExp(`(^|[^A-Za-z0-9_.-])(${escaped})(?![A-Za-z0-9_.-])`, 'gu')
    if (pattern.test(text)) found.push(name)
  }
  return found
}
