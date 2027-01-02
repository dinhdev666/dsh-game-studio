/**
 * DSH Game Studio Host plugin.
 *
 * Registers the packaged studio catalog on DSH's native skill registry and
 * installs project-scoped native guardrails. Installation touches no files;
 * workspace initialization is an explicit project-local operation.
 */
import type { HostContext } from './dsh.js';
/** Plugin row id and Cordis plugin name. */
export declare const name = "dsh-game-studio";
/** The Host registry this bundle depends on. */
export declare const inject: readonly ["skills"];
/** Register the packaged studio skills and native guardrails. */
export declare function apply(ctx: HostContext): void;
export { registerStudioHooks, STUDIO_HOOK_CAPABILITIES } from './hooks/index.js';
export type { HooksHost, StudioHookCapability, StudioHookOptions } from './hooks/index.js';
export { createStudioSkillProvider, runtimePreamble, STUDIO_PROVIDER_NAME, STUDIO_SKILL_RANK } from './skills/provider.js';
export { checkGameDirectory } from './game/check.js';
export { writeGameProvenance } from './game/provenance.js';
export type { GameCheckIssue, GameCheckReport, GameProvenanceFile, GameProvenanceReport } from './game/types.js';
export { validateTriggerEvals, type TriggerKind, type TriggerPrompt, type TriggerValidationReport } from './qa/triggers.js';
export { doctorWorkspace, initializeWorkspace, inspectStudioMarker, isInitializedStudio, readStudioMarker, studioStatus, STUDIO_MARKER, STUDIO_SCHEMA_VERSION, type InitOptions, type InitResult, type StudioMarker, type StudioMarkerInspection, type StudioMarkerStatus, type WorkspaceDoctorIssue, type WorkspaceDoctorReport, type WorkspaceFilePlan, type WorkspaceMigrationPlan, } from './workspace/init.js';
export { configJsonSchema, explainSetting, loadStudioConfig, renderResolvedConfig, resolveConfigJson, resolveSetting, unknownConfigKeys, validateStudioConfig, type ConfigCandidate, type ConfigDiagnostic, type ConfigExplanation, type ConfigResolveJson, type ConfigValidationReport, } from './config/studio-config.js';
export { CliUsageError, parseCliArguments, type ParsedCliArguments, } from './config/cli-args.js';
declare const plugin: {
    name: string;
    inject: readonly ["skills"];
    apply: typeof apply;
};
export default plugin;
