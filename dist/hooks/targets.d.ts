/**
 * Tool-argument and tool-result inspection for studio hooks.
 *
 * Shapes follow the installed DSH file tools: write/edit return `value.path`,
 * apply_patch returns `value.affectedPaths`, and str_replace_editor returns a
 * string while carrying its target in `arguments.path`.
 */
import type { HookToolResultLike } from './types.js';
import { type StudioWorkspace } from './workspace.js';
export declare const FILE_MUTATION_TOOLS: readonly ["write", "edit", "apply_patch", "str_replace_editor"];
export declare const SHELL_TOOLS: readonly ["bash", "pwsh"];
export declare const SENSITIVE_READ_TOOLS: readonly ["read", "grep", "search"];
/** Extract mutation paths from DSH apply_patch text headers. */
export declare function patchHeaderPaths(patch: string): string[];
/** Paths a file-tool call intends to touch, as supplied in its arguments. */
export declare function intendedMutationPaths(exec: {
    readonly name: string;
    readonly arguments: unknown;
}): string[];
/**
 * Actual changed files for a completed file mutation, restricted to the
 * initialized workspace and returned as deduplicated relative POSIX paths.
 */
export declare function changedRelativePaths(workspace: StudioWorkspace, exec: {
    readonly name: string;
    readonly arguments: unknown;
}, result: HookToolResultLike): string[];
/** True for generated runtime files managed by `init --refresh`. */
export declare function isProtectedStudioRuntimePath(relativePath: string): boolean;
/** Protected runtime files among the call's intended mutation targets. */
export declare function protectedRuntimeTargets(workspace: StudioWorkspace, exec: {
    readonly name: string;
    readonly arguments: unknown;
}): string[];
export declare function commandFromExec(exec: {
    readonly arguments: unknown;
}): string | undefined;
export declare function workdirFromExec(exec: {
    readonly arguments: unknown;
}): string | undefined;
export interface SensitiveTargetDenial {
    readonly code: string;
    readonly reason: string;
}
/**
 * Native equivalents of the upstream settings deny rules for private env
 * files and binary engine assets. Only project-relative managed targets are
 * checked for mutations; reads of env files are denied wherever they resolve.
 */
export declare function sensitiveTargetDenial(workspace: StudioWorkspace, toolNameRaw: string, argsRaw: unknown): SensitiveTargetDenial | undefined;
