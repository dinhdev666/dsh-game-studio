/**
 * DSH Game Studio Host plugin.
 *
 * Registers the packaged studio catalog on DSH's native skill registry and
 * installs project-scoped native guardrails. Installation touches no files;
 * workspace initialization is an explicit project-local operation.
 */

import type { HostContext } from './dsh.js'
import { registerStudioHooks, type HooksHost } from './hooks/index.js'
import { packageRootFrom, packageVersionFrom, skillsDirFrom, STUDIO_ID } from './paths.js'
import { createStudioSkillProvider } from './skills/provider.js'

/** Plugin row id and Cordis plugin name. */
export const name = STUDIO_ID

/** The Host registry this bundle depends on. */
export const inject = ['skills'] as const

/** Register the packaged studio skills and native guardrails. */
export function apply(ctx: HostContext): void {
  const packageRoot = packageRootFrom(import.meta.url)
  const skillsDir = skillsDirFrom(packageRoot)
  ctx.skills.registerProvider(() => createStudioSkillProvider({
    skillsDir,
    packageRoot,
    ...(ctx.logger === undefined ? {} : { logger: ctx.logger }),
  }))

  const version = packageVersionFrom(packageRoot) ?? '0.0.0'
  const installHooks = (): (() => void) => registerStudioHooks(
    ctx as unknown as HooksHost,
    {
      ...(ctx.logger === undefined ? {} : { logger: ctx.logger }),
      updatesCheck: true,
      currentVersion: version,
    },
  )
  if (typeof ctx.effect === 'function') {
    ctx.effect(installHooks)
  } else {
    installHooks()
  }
}

export { registerStudioHooks, STUDIO_HOOK_CAPABILITIES } from './hooks/index.js'
export type { HooksHost, StudioHookCapability, StudioHookOptions } from './hooks/index.js'
export { createStudioSkillProvider, runtimePreamble, STUDIO_PROVIDER_NAME, STUDIO_SKILL_RANK } from './skills/provider.js'
export { initializeWorkspace, isInitializedStudio, readStudioMarker, studioStatus, STUDIO_MARKER } from './workspace/init.js'
export { loadStudioConfig, renderResolvedConfig, resolveSetting } from './config/studio-config.js'

const plugin = { name, inject, apply }
export default plugin
