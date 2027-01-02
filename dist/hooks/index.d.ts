/**
 * DSH Game Studio native hooks.
 *
 * The registration is project-scoped: every listener first resolves the
 * calling agent's effective working directory and checks for a valid
 * `<project>/.dsh/game-studio.json` marker. Uninitialized workspaces are never
 * modified, and optional host services are used only when present.
 */
import type { HooksHost, StudioHookOptions } from './types.js';
export type * from './types.js';
export { clearHookRuleCache, compileRuleGlob, compileRuleGlobDetailed, expandBraces, formatRuleAdvisory, matchStudioRules, matchesRuleGlob, parseRuleDocument, RULE_ADVISORY_TAG, RULE_BRACE_EXPANSION_LIMIT, } from './rules.js';
export type { CompiledRuleGlob } from './rules.js';
export { findGitSafetyViolation, findGitCommandInvocations, findShellAdvisoryMessages } from './shell.js';
export type { GitCommandInvocation, GitSafetyViolation, GitViolationKind, ShellFlavor, ShellGuardContext } from './shell.js';
export { STUDIO_MARKER_RELATIVE, STUDIO_RULES_RELATIVE } from './workspace.js';
export { checkReadGuard, isWatchedDesignPath, markdownHeadings, readGuardSettings, READ_GUARD_DEFAULT_KB, READ_GUARD_MAX_HEADINGS } from './read-guard.js';
export type { ReadGuardRefusal, ReadGuardSettings } from './read-guard.js';
export { checkAssetPath, formatAssetAdvisory, formatWriteAdvisory, isSubagentCaller, skillChangeAdvisory, snapshotMutationTargets, writeGuardAdvisories, yamlLeaves, } from './write-guard.js';
export type { FileSnapshot } from './write-guard.js';
export { registryGuardAdvisories } from './registry-guard.js';
export { analyzeCommitCommand, formatCommitWarnings } from './commit-guard.js';
export type { CommitAnalysis } from './commit-guard.js';
export { buildOrientation } from './orientation.js';
export { appendCompactionLog, archiveSessionState } from './session-state.js';
export { isNewerVersion, readUpdateCache, refreshUpdateCache, resetUpdateRefreshState, updateNotice, updatesEnabled, UPDATE_REPOSITORY } from './updates.js';
export type { UpdateOptions } from './updates.js';
export { cachedStudioConfig, clearHookConfigCache, preferenceSources } from './config-cache.js';
export { GUARD_AUDIT_ENV, GUARD_AUDIT_MAX_BYTES, GUARD_AUDIT_RELATIVE, formatGuardAuditSummary, guardAuditDigest, guardAuditSettings, recordGuardDecision, summarizeGuardAudit } from './guard-audit.js';
export type { GuardAuditDecision, GuardAuditEvent, GuardAuditOptions, GuardAuditSettings, GuardAuditSummaryEntry, GuardAuditSummaryReport } from './guard-audit.js';
/** Machine-readable description of every native hook this module installs. */
export declare const STUDIO_HOOK_CAPABILITIES: readonly [{
    readonly id: "rule-advisories";
    readonly kind: "tool-result-enrichment";
    readonly events: readonly ["tools/post-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "After a successful write, edit, apply_patch, or mutating str_replace_editor call, attaches the text of matching .dsh/rules/*.md path-scoped rules to the model-visible tool result.";
}, {
    readonly id: "read-guard";
    readonly kind: "pre-action-guard";
    readonly events: readonly ["tools/pre-execute"];
    readonly tools: readonly ["read"];
    readonly scope: "initialized-project";
    readonly summary: "Refuses a whole-file read of a design/, docs/architecture/ or production/session-state/ document over features.read_guard_kb (default 40 KB) and returns its heading index. Ranged reads always pass; features.read_guard can turn it off.";
}, {
    readonly id: "git-safety";
    readonly kind: "pre-action-guard";
    readonly events: readonly ["tools/pre-execute"];
    readonly tools: readonly ["bash", "pwsh"];
    readonly scope: "initialized-project";
    readonly summary: "Denies git commit --no-verify/-n, force pushes, git reset --hard, forced git clean, recursive forced rm/Remove-Item, sudo, world-writable chmod 777, and mirrors upstream path protections for secrets and binary Unreal assets.";
}, {
    readonly id: "sensitive-path-guard";
    readonly kind: "pre-action-guard";
    readonly events: readonly ["tools/pre-execute"];
    readonly tools: readonly ["read", "write", "edit", "apply_patch", "str_replace_editor", "grep", "search"];
    readonly scope: "initialized-project";
    readonly summary: "Denies reading, viewing, searching or modifying .env* secret files (including case variants and symlink aliases; .env.example and .env.sample are allowed) and denies text-tool edits of .uasset/.umap binary assets.";
}, {
    readonly id: "generated-runtime-guard";
    readonly kind: "pre-action-guard";
    readonly events: readonly ["tools/pre-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "Denies file-tool mutations of the generated .dsh/runtime tree, .dsh/scripts/game-studio.mjs launcher, and .dsh/game-studio.json marker.";
}, {
    readonly id: "commit-validation";
    readonly kind: "pre-action-guard";
    readonly events: readonly ["tools/pre-execute", "tools/post-execute"];
    readonly tools: readonly ["bash", "pwsh"];
    readonly scope: "initialized-project";
    readonly summary: "Blocks git commits whose staged data JSON is invalid; appends workflow-tier design section, hardcoded gameplay value, TODO-owner and unresolved code-root observations.";
}, {
    readonly id: "write-guard";
    readonly kind: "tool-result-enrichment";
    readonly events: readonly ["tools/pre-execute", "tools/post-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "Warns after writes that overwrite never-overwrite files, set invalid or locked config values, omit prototype headers or cross the prototype boundary, touch strings under an ACTIVE freeze, or let a subagent write outside its exception.";
}, {
    readonly id: "registry-guard";
    readonly kind: "tool-result-enrichment";
    readonly events: readonly ["tools/pre-execute", "tools/post-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "Warns when a write removes entries, changes statuses to unsupported values, or breaks layout in the entity or TR-ID registry.";
}, {
    readonly id: "asset-validation";
    readonly kind: "tool-result-enrichment";
    readonly events: readonly ["tools/post-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "After a write under assets/, Assets/ or Content/, reports invalid data JSON as a corrective advisory and warns on Godot asset filenames that are not lowercase with underscores.";
}, {
    readonly id: "skill-change-advisories";
    readonly kind: "tool-result-enrichment";
    readonly events: readonly ["tools/post-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "After a change under .dsh/skills/<name>/, tells the model to run /skill-test static <name>.";
}, {
    readonly id: "shell-advisories";
    readonly kind: "tool-result-enrichment";
    readonly events: readonly ["tools/post-execute"];
    readonly tools: readonly ["bash", "pwsh"];
    readonly scope: "initialized-project";
    readonly summary: "Appends reminders for pushes to main, master or release/* branches and for git tag, git merge, gh release, butler push and steamcmd +run_app_build actions.";
}, {
    readonly id: "studio-context";
    readonly kind: "prompt-context";
    readonly events: readonly ["systemPrompt.context"];
    readonly scope: "initialized-project";
    readonly summary: "Contributes a short workspace guide plus bounded session orientation (git, config, stage, sprint, checkpoint, gaps) only for initialized sessions; optional cached update notice.";
}, {
    readonly id: "agent-audit-log";
    readonly kind: "lifecycle-log";
    readonly events: readonly ["agent/created", "agent/disposed"];
    readonly scope: "initialized-project";
    readonly summary: "Best-effort appends concise agent lifecycle records to production/session-logs/agent-audit.log for initialized project workspaces only.";
}, {
    readonly id: "session-checkpoint-archive";
    readonly kind: "lifecycle-log";
    readonly events: readonly ["agent/created", "agent/turn-stopping"];
    readonly scope: "initialized-project";
    readonly summary: "Logs a compaction marker when a session resumes from compaction and archives changed session-state checkpoints and git activity at root-agent turn end, honoring features.session_state. Never deletes active.md.";
}, {
    readonly id: "guard-decision-audit";
    readonly kind: "lifecycle-log";
    readonly events: readonly ["tools/pre-execute", "tools/post-execute"];
    readonly tools: readonly ["read", "write", "edit", "apply_patch", "str_replace_editor", "bash", "pwsh", "grep", "search"];
    readonly scope: "initialized-project";
    readonly summary: "When features.guard_audit is on, appends opt-in JSON Lines guard decisions with stable codes and command digests to production/session-logs/guard-audit.jsonl, bounded and rotated; disabled by default.";
}];
/**
 * Register native studio hooks on a DSH host context.
 *
 * @param ctx host context exposing `on` and optional working-directory,
 *   system-prompt, and logger services.
 * @param options feature switches, logger override, and test clock.
 * @returns an idempotent disposer that removes every listener and contribution.
 */
export declare function registerStudioHooks(ctx: HooksHost, options?: StudioHookOptions): () => void;
