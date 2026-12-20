/**
 * Native read guard for large design documents.
 *
 * A whole-file read of a watched document above the configured size bar is
 * refused before dispatch and replaced with a bounded heading index, so the
 * next call can read the section it needs. Ranged reads always pass.
 */
import { type StudioWorkspace } from './workspace.js';
export declare const READ_GUARD_DEFAULT_KB = 40;
export declare const READ_GUARD_MAX_HEADINGS = 40;
export interface ReadGuardSettings {
    readonly enabled: boolean;
    readonly thresholdBytes: number;
}
export interface ReadGuardRefusal {
    readonly relativePath: string;
    readonly bytes: number;
    readonly thresholdBytes: number;
    readonly reason: string;
}
/** Resolve features.read_guard and features.read_guard_kb with local -> project -> default precedence. */
export declare function readGuardSettings(root: string): ReadGuardSettings;
/** True for the three watched document roots; images, PDFs and notebooks are excluded. */
export declare function isWatchedDesignPath(relativePath: string): boolean;
/** Return markdown headings with 1-based line numbers, skipping fenced code blocks. */
export declare function markdownHeadings(text: string): Array<{
    readonly line: number;
    readonly heading: string;
}>;
/** Inspect a pending `read` call; return a refusal only when the whole read should be refused. */
export declare function checkReadGuard(workspace: StudioWorkspace, args: unknown): ReadGuardRefusal | undefined;
