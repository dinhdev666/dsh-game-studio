/**
 * Native DSH skill provider for the packaged DSH Game Studio catalog.
 */

import { open, readFile, readdir } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type {
  Logger,
  SkillCandidate,
  SkillDefinition,
  SkillLookupOptions,
  SkillProvider,
} from '../dsh.js'
import { STUDIO_ID, STUDIO_LAUNCHER, STUDIO_MARKER, toPosixPath } from '../paths.js'
import { parseSkillDocument, parseSkillFrontmatter, readFrontmatterPrefix, type SkillFrontmatter } from './frontmatter.js'

export const STUDIO_PROVIDER_NAME = STUDIO_ID

/**
 * Packaged skills sit below a user's project and user skills and alongside
 * other bundled catalogs, so they never shadow a project's own instructions.
 */
export const STUDIO_SKILL_RANK = 550

const SKILL_FILE = 'SKILL.md'

function aborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true
}

export interface StudioSkillProviderOptions {
  /** Absolute path to the packaged `studio/skills` directory. */
  readonly skillsDir: string
  /** Absolute path to this plugin's installed package root. */
  readonly packageRoot: string
  readonly logger?: Logger
  readonly providerName?: string
  readonly rank?: number
}

interface Locator {
  readonly directory: string
  readonly path: string
}

function locatorOf(candidate: SkillCandidate): Locator | undefined {
  const locator = candidate.locator
  if (typeof locator !== 'object' || locator === null) return undefined
  const record = locator as Record<string, unknown>
  if (typeof record.directory !== 'string' || typeof record.path !== 'string') return undefined
  return { directory: record.directory, path: record.path }
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT'
}

async function hasBodyContent(
  handle: Awaited<ReturnType<typeof open>>,
  offset: number,
  size: number,
): Promise<boolean> {
  const buffer = Buffer.allocUnsafe(4096)
  let position = offset
  while (position < size) {
    const length = Math.min(buffer.length, size - position)
    const { bytesRead } = await handle.read(buffer, 0, length, position)
    if (bytesRead <= 0) break
    if (/\S/u.test(buffer.subarray(0, bytesRead).toString('utf8'))) return true
    position += bytesRead
  }
  return false
}

/**
 * Build a compact, platform-aware runtime note for skills served directly from
 * the installed package. Once a workspace is initialized its own project skill
 * takes precedence and DSH supplies that project skill's directory instead.
 */
export function runtimePreamble(packageRoot: string, skillName: string): string {
  const root = toPosixPath(resolve(packageRoot))
  const cli = `${root}/dist/cli.js`
  return [
    '> **DSH Game Studio runtime.** This skill is provided by the installed DSH Game Studio plugin.',
    `> Before running a studio workflow, check whether this workspace is initialized by looking for \`${STUDIO_MARKER}\`.`,
    `> If it is absent, run \`node "${cli}" init --target .\` with your shell tool, then continue from the initialized workspace.`,
    `> In an initialized workspace the packaged studio guide for this skill is \`.dsh/skills/${skillName}/SKILL.md\`, and studio utilities run through \`node ${STUDIO_LAUNCHER}\`.`,
    '> Studio guardrails are active only in initialized workspaces.',
  ].join('\n')
}

/** Create a provider over the package's generated studio skill tree. */
export function createStudioSkillProvider(options: StudioSkillProviderOptions): SkillProvider {
  const root = resolve(options.skillsDir)
  const packageRoot = resolve(options.packageRoot)
  if (!isInside(packageRoot, root)) {
    throw new Error('dsh-game-studio: skillsDir must be inside the plugin package')
  }
  const providerName = options.providerName ?? STUDIO_PROVIDER_NAME
  const rank = options.rank ?? STUDIO_SKILL_RANK
  const logger = options.logger
  const canonicalRoot = (() => {
    try {
      return realpathSync(root)
    } catch {
      return root
    }
  })()
  const isContained = (candidate: string): boolean => {
    if (!isInside(root, candidate)) return false
    let real: string
    try {
      real = realpathSync(candidate)
    } catch {
      // Missing entries stay lexical; their existing parent was checked.
      return true
    }
    return isInside(canonicalRoot, real)
  }

  function candidateOf(frontmatter: SkillFrontmatter, path: string, directory: string): SkillCandidate {
    return {
      name: frontmatter.name,
      description: frontmatter.description,
      ...(frontmatter.whenToUse === undefined ? {} : { whenToUse: frontmatter.whenToUse }),
      invocation: {
        modelInvocable: frontmatter.modelInvocable,
        userInvocable: frontmatter.userInvocable,
      },
      source: 'custom',
      provider: providerName,
      path,
      resourceBase: { kind: 'directory', path: directory },
      rank,
      locator: { directory, path } satisfies Locator,
    }
  }

  type Loaded =
    | { readonly ok: true; readonly candidate: SkillCandidate; readonly content: string }
    | { readonly ok: false; readonly incomplete: boolean }

  async function readCandidate(directory: string): Promise<Loaded> {
    const path = join(directory, SKILL_FILE)
    if (!isContained(directory) || !isContained(path)) return { ok: false, incomplete: false }
    let raw: string
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      if (!isMissingFile(error)) logger?.warn(`dsh-game-studio: cannot read ${path}: ${String(error)}`)
      return { ok: false, incomplete: !isMissingFile(error) }
    }
    const parsed = parseSkillDocument(raw)
    if (!parsed.ok) {
      logger?.warn(`dsh-game-studio: skipped ${path}: ${parsed.reason}`)
      return { ok: false, incomplete: false }
    }
    const candidate = candidateOf(parsed.frontmatter, path, directory)
    return { ok: true, candidate, content: parsed.body }
  }

  async function readCandidateHeader(directory: string): Promise<Loaded> {
    const path = join(directory, SKILL_FILE)
    if (!isContained(directory) || !isContained(path)) return { ok: false, incomplete: false }
    let raw: string
    let hasContent = true
    try {
      const handle = await open(path, 'r')
      try {
        raw = await readFrontmatterPrefix(handle)
        const fileBytes = (await handle.stat()).size
        const prefixBytes = Buffer.byteLength(raw, 'utf8')
        if (fileBytes <= prefixBytes) hasContent = false
        else hasContent = await hasBodyContent(handle, prefixBytes, fileBytes)
      } finally {
        await handle.close()
      }
    } catch (error) {
      if (!isMissingFile(error)) logger?.warn(`dsh-game-studio: cannot read ${path}: ${String(error)}`)
      return { ok: false, incomplete: !isMissingFile(error) }
    }
    const parsed = parseSkillFrontmatter(raw)
    if (!parsed.ok) {
      logger?.warn(`dsh-game-studio: skipped ${path}: ${parsed.reason}`)
      return { ok: false, incomplete: false }
    }
    if (!hasContent) {
      logger?.warn(`dsh-game-studio: skipped ${path}: empty skill body`)
      return { ok: false, incomplete: false }
    }
    return { ok: true, candidate: candidateOf(parsed.frontmatter, path, directory), content: '' }
  }

  async function list(options?: SkillLookupOptions): Promise<{ candidates: readonly SkillCandidate[]; complete: boolean }> {
    if (aborted(options?.signal)) return { candidates: [], complete: false }
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch (error) {
      logger?.warn(`dsh-game-studio: cannot read skill catalog at ${root}: ${String(error)}`)
      return { candidates: [], complete: false }
    }
    const candidates: SkillCandidate[] = []
    let complete = true
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue
      if (aborted(options?.signal)) return { candidates, complete: false }
      const record = await readCandidateHeader(join(root, entry.name))
      if (record.ok) candidates.push(record.candidate)
      else if (record.incomplete) complete = false
    }
    return { candidates, complete }
  }

  async function get(candidate: SkillCandidate, options: SkillLookupOptions = {}): Promise<SkillDefinition | undefined> {
    if (aborted(options.signal)) return undefined
    const locator = locatorOf(candidate)
    if (locator === undefined) return undefined
    const record = await readCandidate(locator.directory)
    if (!record.ok) return undefined
    const content = `${runtimePreamble(packageRoot, record.candidate.name)}\n\n${record.content}\n`
    return { ...record.candidate, content }
  }

  return { name: providerName, list, get }
}
