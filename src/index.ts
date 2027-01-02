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
export { checkGameDirectory } from './game/check.js'
export { writeGameProvenance } from './game/provenance.js'
export type { GameCheckIssue, GameCheckReport, GameProvenanceFile, GameProvenanceReport } from './game/types.js'
export { validateTriggerEvals, type TriggerKind, type TriggerPrompt, type TriggerValidationReport } from './qa/triggers.js'
export {
  doctorWorkspace,
  initializeWorkspace,
  inspectStudioMarker,
  isInitializedStudio,
  readStudioMarker,
  studioStatus,
  STUDIO_MARKER,
  STUDIO_SCHEMA_VERSION,
  type InitOptions,
  type InitResult,
  type StudioMarker,
  type StudioMarkerInspection,
  type StudioMarkerStatus,
  type WorkspaceDoctorIssue,
  type WorkspaceDoctorReport,
  type WorkspaceFilePlan,
  type WorkspaceMigrationPlan,
} from './workspace/init.js'
export {
  configJsonSchema,
  explainSetting,
  loadStudioConfig,
  renderResolvedConfig,
  resolveConfigJson,
  resolveSetting,
  unknownConfigKeys,
  validateStudioConfig,
  type ConfigCandidate,
  type ConfigDiagnostic,
  type ConfigExplanation,
  type ConfigResolveJson,
  type ConfigValidationReport,
} from './config/studio-config.js'
export {
  CliUsageError,
  parseCliArguments,
  type ParsedCliArguments,
} from './config/cli-args.js'

const plugin = { name, inject, apply }
export default plugin
