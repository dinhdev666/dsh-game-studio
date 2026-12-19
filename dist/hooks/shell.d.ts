/**
 * Conservative git safety checks for shell tool calls.
 *
 * The parser reads shell quoting, command chains, common prefixes, `cd`
 * changes, and simple shell wrappers. Anything it cannot establish statically
 * is allowed: the guard blocks only the two high-signal actions below.
 */
export type ShellFlavor = 'bash' | 'pwsh';
export interface ShellGuardContext {
    readonly workspaceRoot: string;
    /** Tool-level workdir argument; defaults to the initialized project root. */
    readonly workdir?: string | undefined;
}
export type GitViolationKind = 'commit-no-verify' | 'force-push-protected';
export interface GitSafetyViolation {
    readonly kind: GitViolationKind;
    readonly branch?: string;
    readonly summary: string;
    readonly reason: string;
}
/**
 * Inspect one bash or PowerShell command for blocked git operations in an
 * initialized project workspace. Returns undefined when the command is safe,
 * targets another directory, or cannot be parsed with confidence.
 */
export declare function findGitSafetyViolation(command: string, flavor: ShellFlavor, context: ShellGuardContext): GitSafetyViolation | undefined;
