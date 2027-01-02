/**
 * Shared deterministic filesystem helpers for the studio scripts.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join, sep } from 'node:path'

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export function toPosix(path: string): string {
  return path.split(sep).join('/')
}

/** Deterministic codepoint comparator independent of the process locale. */
export function compareCodepoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * List files below a root with deterministic codepoint traversal. Set
 * `tolerateMissing` when a missing root means an empty tree rather than an
 * error.
 */
export function walkFiles(root: string, tolerateMissing = false): string[] {
  const files: string[] = []
  if (tolerateMissing && !existsSync(root)) return files
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => compareCodepoint(a.name, b.name))) {
    if (entry.isDirectory()) {
      for (const child of walkFiles(join(root, entry.name), tolerateMissing)) {
        files.push(`${entry.name}/${child}`)
      }
    } else if (entry.isFile()) {
      files.push(entry.name)
    }
  }
  return files
}
