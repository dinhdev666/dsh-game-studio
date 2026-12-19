/**
 * Native DSH skill provider for the packaged DSH Game Studio catalog.
 */

import { readFile, readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type {
  Logger,
  SkillCandidate,
  SkillDefinition,
  SkillLookupOptions,
  SkillProvider,
} from '../dsh.js'
import { parseSkillDocument } from './frontmatter.js'

export const STUDIO_PROVIDER_NAME = 'dsh-game-studio'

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

function posix(path: string): string {
  return path.split(sep).join('/')
}

/**
 * Build a compact, platform-aware runtime note for skills served directly from
 * the installed package. Once a workspace is initialized its own project skill
 * takes precedence and DSH supplies that project skill's directory instead.
 */
export function runtimePreamble(packageRoot: string, skillName: string): string {
  const root = posix(resolve(packageRoot))
  const cli = `${root}/dist/cli.js`
  return [
    '> **DSH Game Studio runtime.** This skill is provided by the installed DSH Game Studio plugin.',
    '> Before running a studio workflow, check whether this workspace is initialized by looking for `.dsh/game-studio.json`.',
    `> If it is absent, run \`node "${cli}" init --target .\` with your shell tool, then continue from the initialized workspace.`,
    `> In an initialized workspace the packaged studio guide for this skill is \`.dsh/skills/${skillName}/SKILL.md\`, and studio utilities run through \`node .dsh/scripts/game-studio.mjs\`.`,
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

  async function readCandidate(directory: string): Promise<{ candidate: SkillCandidate; content: string } | undefined> {
    const path = join(directory, SKILL_FILE)
    if (!isInside(root, directory) || !isInside(root, path)) return undefined
    let raw: string
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      return undefined
    }
    const parsed = parseSkillDocument(raw)
    if (!parsed.ok) {
      logger?.warn(`dsh-game-studio: skipped ${path}: ${parsed.reason}`)
      return undefined
    }
    const { frontmatter } = parsed
    const candidate: SkillCandidate = {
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
    return { candidate, content: parsed.body }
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
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue
      if (aborted(options?.signal)) return { candidates, complete: false }
      const record = await readCandidate(join(root, entry.name))
      if (record !== undefined) candidates.push(record.candidate)
    }
    return { candidates, complete: true }
  }

  async function get(candidate: SkillCandidate, options: SkillLookupOptions = {}): Promise<SkillDefinition | undefined> {
    if (aborted(options.signal)) return undefined
    const locator = locatorOf(candidate)
    if (locator === undefined) return undefined
    const record = await readCandidate(locator.directory)
    if (record === undefined) return undefined
    const content = `${runtimePreamble(packageRoot, record.candidate.name)}\n\n${record.content}\n`
    return { ...record.candidate, content }
  }

  return { name: providerName, list, get }
}
