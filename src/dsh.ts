/**
 * Structural contracts for the DeepSeek Harness services this bundle uses.
 *
 * DSH ships these packages inside its application archive, so the plugin keeps
 * its own small structural declarations instead of depending on a particular
 * extraction of the runtime.
 */

export interface Logger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

export interface SkillInvocationPolicy {
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
}

export interface SkillResourceBase {
  readonly kind: 'directory'
  readonly path: string
}

export interface SkillSummary {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly invocation: SkillInvocationPolicy
  readonly source: string
  readonly provider: string
  readonly path?: string
  readonly resourceBase?: SkillResourceBase
}

export interface SkillCandidate extends SkillSummary {
  readonly rank: number
  readonly locator: unknown
}

export interface SkillDefinition extends SkillSummary {
  readonly content: string
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface SkillLookupOptions {
  readonly cwd?: string
  readonly host?: string
  readonly signal?: AbortSignal
}

export interface SkillProvider {
  readonly name: string
  readonly list: (
    options: SkillLookupOptions,
  ) => Promise<readonly SkillCandidate[] | { readonly candidates: readonly SkillCandidate[]; readonly complete: boolean }>
  readonly get: (
    candidate: SkillCandidate,
    options: SkillLookupOptions,
  ) => Promise<SkillDefinition | undefined>
}

export interface SkillProviderControl {
  readonly signal: AbortSignal
  readonly invalidate: () => void
}

export interface SkillsService {
  registerProvider(create: (control: SkillProviderControl) => SkillProvider): () => void
}

export interface EventContext {
  on(event: string, listener: (...args: unknown[]) => unknown): () => void
}

export interface HostContext extends EventContext {
  readonly skills: SkillsService
  readonly logger?: Logger
  readonly workingDirectory?: {
    get(session: unknown): string
  }
  readonly effect?: (callback: () => (() => void) | void) => () => void
}

/** Register a factory on `ctx.skills` and return the provider it created. */
export function registerSkillProvider(
  ctx: Pick<HostContext, 'skills'>,
  factory: () => SkillProvider,
): SkillProvider {
  const provider = factory()
  ctx.skills.registerProvider(() => provider)
  return provider
}
