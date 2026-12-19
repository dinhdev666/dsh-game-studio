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
export { compileRuleGlob, expandBraces, formatRuleAdvisory, matchStudioRules, matchesRuleGlob, parseRuleDocument, RULE_ADVISORY_TAG, } from './rules.js';
export { findGitSafetyViolation } from './shell.js';
export type { GitSafetyViolation, GitViolationKind, ShellFlavor, ShellGuardContext } from './shell.js';
export { STUDIO_MARKER_RELATIVE, STUDIO_RULES_RELATIVE } from './workspace.js';
/** Machine-readable description of every native hook this module installs. */
export declare const STUDIO_HOOK_CAPABILITIES: readonly [{
    readonly id: "rule-advisories";
    readonly kind: "tool-result-enrichment";
    readonly events: readonly ["tools/post-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "After a successful write, edit, apply_patch, or mutating str_replace_editor call, attaches the text of matching .dsh/rules/*.md path-scoped rules to the model-visible tool result.";
}, {
    readonly id: "git-safety";
    readonly kind: "pre-action-guard";
    readonly events: readonly ["tools/pre-execute"];
    readonly tools: readonly ["bash", "pwsh"];
    readonly scope: "initialized-project";
    readonly summary: "Denies git commit --no-verify/-n and force pushes (--force, -f, --force-with-lease, or a + refspec) whose destination is main/master in the initialized project, including simple chains, cd, -C, and shell wrappers.";
}, {
    readonly id: "generated-runtime-guard";
    readonly kind: "pre-action-guard";
    readonly events: readonly ["tools/pre-execute"];
    readonly tools: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
    readonly scope: "initialized-project";
    readonly summary: "Denies file-tool mutations of the generated .dsh/runtime tree, .dsh/scripts/game-studio.mjs launcher, and .dsh/game-studio.json marker.";
}, {
    readonly id: "studio-context";
    readonly kind: "prompt-context";
    readonly events: readonly ["systemPrompt.context"];
    readonly scope: "initialized-project";
    readonly summary: "Contributes a short workspace guide to assembled runtime context only for sessions whose effective working directory is initialized.";
}, {
    readonly id: "agent-audit-log";
    readonly kind: "lifecycle-log";
    readonly events: readonly ["agent/created", "agent/disposed"];
    readonly scope: "initialized-project";
    readonly summary: "Best-effort appends concise agent lifecycle records to production/session-logs/agent-audit.log for initialized project workspaces only.";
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
