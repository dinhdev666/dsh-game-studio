/**
 * Native commit validation.
 *
 * Mirrors the upstream commit hook without Python or shell helpers: invalid
 * staged data JSON blocks the commit before dispatch; design-section,
 * hardcoded-value and TODO-owner observations are returned to be appended
 * after the commit tool runs.
 */
import { type ShellFlavor } from './shell.js';
import { type StudioWorkspace } from './workspace.js';
export interface CommitAnalysis {
    readonly blocking?: string;
    readonly warnings: readonly string[];
}
/** Inspect git commit invocations in a pending shell call. */
export declare function analyzeCommitCommand(workspace: StudioWorkspace, command: string, flavor: ShellFlavor, workdir?: string): CommitAnalysis;
/** Format commit warnings for the model-visible tool result. */
export declare function formatCommitWarnings(warnings: readonly string[]): string;
/** True when git is available in this environment. */
export declare function hasGit(): boolean;
