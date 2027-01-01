/**
 * Canonical upstream and package metadata for generators and verifiers.
 *
 * Upstream values live here and are written to `upstream.lock.json` by the
 * catalog generator. Package/release values are read from `package.json` so a
 * version bump does not require editing a verifier.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface UpstreamMetadata {
  readonly name: string
  readonly repository: string
  readonly version: string
  readonly commit: string
  readonly license: string
  readonly copyright: string
  readonly references?: readonly ReferenceMetadata[]
}

export interface ReferenceMetadata {
  readonly name: string
  readonly repository: string
  readonly version: string
  readonly commit: string
  readonly license: string
  readonly copyright: string
}

export const REFERENCE_METADATA: readonly ReferenceMetadata[] = Object.freeze([
  {
    name: 'awesome-gamedev-agent-skills',
    repository: 'https://github.com/gamedev-skills/awesome-gamedev-agent-skills',
    version: '3.1.0+unreleased',
    commit: '1963ef1e45628f2e7ade9acf23ef5f2cb09c0c74',
    license: 'Apache-2.0',
    copyright: 'Copyright 2026 Abhishek Barali and the awesome-gamedev-agent-skills contributors',
  },
  {
    name: 'opengame',
    repository: 'https://github.com/nexu-io/opengame',
    version: '0.0.1',
    commit: '8b497f8fa76efedcfa763bd20bb793b12366e5a9',
    license: 'Apache-2.0',
    copyright: 'Copyright 2026 the opengame contributors',
  },
])

export const UPSTREAM_METADATA: UpstreamMetadata = Object.freeze({
  name: 'Claude Code Game Studios',
  repository: 'https://github.com/Donchitos/Claude-Code-Game-Studios',
  version: '1.3.0',
  commit: 'abc0de79d6ceb0b5d7aa693945849b3937afbe6a',
  license: 'MIT',
  copyright: 'Copyright (c) 2026 Donchitos',
  references: REFERENCE_METADATA,
})

/** Full upstream license text, including the copyright line for the pinned release. */
export function upstreamLicenseText(metadata: UpstreamMetadata = UPSTREAM_METADATA): string {
  return [
    'MIT License',
    '',
    metadata.copyright,
    '',
    'Permission is hereby granted, free of charge, to any person obtaining a copy',
    'of this software and associated documentation files (the "Software"), to deal',
    'in the Software without restriction, including without limitation the rights',
    'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
    'copies of the Software, and to permit persons to whom the Software is',
    'furnished to do so, subject to the following conditions:',
    '',
    'The above copyright notice and this permission notice shall be included in all',
    'copies or substantial portions of the Software.',
    '',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
    'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
    'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
    'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
    'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
    'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
    'SOFTWARE.',
  ].join('\n')
}

export function upstreamLockText(metadata: UpstreamMetadata = UPSTREAM_METADATA): string {
  return `${JSON.stringify(metadata, null, 2)}\n`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredString(record: Record<string, unknown>, key: string, label: string): string {
  const value = record[key]
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${label}: ${key} must be a non-empty string`)
  return value
}

export function parseUpstreamLock(text: string, label = 'upstream.lock.json'): UpstreamMetadata {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error(`${label}: invalid JSON (${error instanceof Error ? error.message : String(error)})`)
  }
  if (!isRecord(parsed)) throw new Error(`${label}: must be a JSON object`)
  const base = {
    name: requiredString(parsed, 'name', label),
    repository: requiredString(parsed, 'repository', label),
    version: requiredString(parsed, 'version', label),
    commit: requiredString(parsed, 'commit', label),
    license: requiredString(parsed, 'license', label),
    copyright: requiredString(parsed, 'copyright', label),
  }
  let references: ReferenceMetadata[] | undefined
  if (parsed.references !== undefined) {
    if (!Array.isArray(parsed.references)) throw new Error(`${label}: references must be an array`)
    references = parsed.references.map((entry, index) => {
      if (!isRecord(entry)) throw new Error(`${label}: references[${index}] must be an object`)
      const reference: ReferenceMetadata = {
        name: requiredString(entry, 'name', `${label} references[${index}]`),
        repository: requiredString(entry, 'repository', `${label} references[${index}]`),
        version: requiredString(entry, 'version', `${label} references[${index}]`),
        commit: requiredString(entry, 'commit', `${label} references[${index}]`),
        license: requiredString(entry, 'license', `${label} references[${index}]`),
        copyright: requiredString(entry, 'copyright', `${label} references[${index}]`),
      }
      if (!/^[a-f0-9]{40}$/u.test(reference.commit)) throw new Error(`${label}: references[${index}].commit must be a full 40-character SHA`)
      if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(reference.repository)) throw new Error(`${label}: references[${index}].repository must be a plain GitHub URL`)
      return reference
    })
  }
  const metadata: UpstreamMetadata = { ...base, ...(references === undefined ? {} : { references }) }
  if (!/^[a-f0-9]{40}$/u.test(metadata.commit)) throw new Error(`${label}: commit must be a full 40-character SHA`)
  if (metadata.license !== 'MIT') throw new Error(`${label}: license must be MIT`)
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(metadata.repository)) {
    throw new Error(`${label}: repository must be a plain GitHub URL`)
  }
  if (!/^Copyright \(c\) \d{4} /u.test(metadata.copyright)) throw new Error(`${label}: copyright must start with "Copyright (c) <year> "`)
  return metadata
}

export function loadUpstreamLock(repoRoot: string): UpstreamMetadata {
  const path = join(repoRoot, 'upstream.lock.json')
  return parseUpstreamLock(readFileSync(path, 'utf8'), 'upstream.lock.json')
}

export interface PackageManifest {
  readonly name: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly license: string
  readonly private: boolean
  readonly type: string
  readonly packageManager: string
  readonly engines: Readonly<Record<string, string>>
  readonly files: readonly string[]
  readonly scripts: Readonly<Record<string, string>>
  readonly keywords: readonly string[]
  readonly dsh: Readonly<Record<string, unknown>>
  readonly exports: Readonly<Record<string, unknown>>
  readonly bin: Readonly<Record<string, string>>
}

export function parsePackageManifest(text: string, label = 'package.json'): PackageManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error(`${label}: invalid JSON (${error instanceof Error ? error.message : String(error)})`)
  }
  if (!isRecord(parsed)) throw new Error(`${label}: must be a JSON object`)
  const engines = isRecord(parsed.engines)
    ? Object.fromEntries(Object.entries(parsed.engines).map(([key]) => [key, requiredString(parsed.engines as Record<string, unknown>, key, label)]))
    : {}
  const scripts = isRecord(parsed.scripts)
    ? Object.fromEntries(Object.entries(parsed.scripts).map(([key]) => [key, requiredString(parsed.scripts as Record<string, unknown>, key, label)]))
    : {}
  const files = Array.isArray(parsed.files) ? parsed.files.map((entry) => {
    if (typeof entry !== 'string') throw new Error(`${label}: files entries must be strings`)
    return entry
  }) : []
  const keywords = Array.isArray(parsed.keywords) ? parsed.keywords.map((entry) => {
    if (typeof entry !== 'string') throw new Error(`${label}: keywords entries must be strings`)
    return entry
  }) : []
  const bin = isRecord(parsed.bin)
    ? Object.fromEntries(Object.entries(parsed.bin).map(([key]) => [key, requiredString(parsed.bin as Record<string, unknown>, key, label)]))
    : {}
  return {
    name: requiredString(parsed, 'name', label),
    version: requiredString(parsed, 'version', label),
    description: requiredString(parsed, 'description', label),
    author: requiredString(parsed, 'author', label),
    license: requiredString(parsed, 'license', label),
    private: parsed.private === true,
    type: requiredString(parsed, 'type', label),
    packageManager: requiredString(parsed, 'packageManager', label),
    engines,
    files,
    scripts,
    keywords,
    dsh: isRecord(parsed.dsh) ? parsed.dsh : {},
    exports: isRecord(parsed.exports) ? parsed.exports : {},
    bin,
  }
}

export function loadPackageManifest(repoRoot: string): PackageManifest {
  return parsePackageManifest(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
}
