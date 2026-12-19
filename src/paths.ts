import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Absolute installed package root, resolved from a compiled module URL. */
export function packageRootFrom(moduleUrl: string): string {
  return join(dirname(fileURLToPath(moduleUrl)), '..')
}

export function studioDirFrom(packageRoot: string): string {
  return join(packageRoot, 'studio')
}

export function skillsDirFrom(packageRoot: string): string {
  return join(packageRoot, 'studio', 'skills')
}
