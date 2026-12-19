import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'node:test'

export interface TemporaryDirectories {
  temp(prefix: string): string
}

export function isReadonlyArray<T>(value: unknown): value is readonly T[] {
  return Array.isArray(value)
}

/** Track and remove temporary directories at the end of each test. */
export function useTemporaryDirectories(): TemporaryDirectories {
  const directories: string[] = []
  afterEach(() => {
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
  })
  return {
    temp(prefix: string): string {
      const directory = mkdtempSync(join(tmpdir(), prefix))
      directories.push(directory)
      return directory
    },
  }
}
