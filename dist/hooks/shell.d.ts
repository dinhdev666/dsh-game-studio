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
export type GitViolationKind = 'commit-no-verify' | 'force-push-protected' | 'force-push' | 'destructive-git' | 'recursive-delete' | 'privilege-escalation' | 'unsafe-permissions';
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
/**
 * Warning-only shell advisories: protected-branch pushes and release actions
 * that should be confirmed by the user. DSH pre-execute cannot carry a warning
 * with an allow decision, so these are appended after dispatch.
 */
export declare function findShellAdvisoryMessages(command: string, flavor: ShellFlavor, context: ShellGuardContext): string[];
export interface GitCommandInvocation {
    readonly subcommand: string;
    readonly args: ReadonlyArray<{
        readonly value: string;
        readonly dynamic: boolean;
    }>;
    readonly cwd?: string;
    readonly repoOverridden: boolean;
}
/** Extract git subcommand invocations with their effective working directory. */
export declare function findGitCommandInvocations(command: string, flavor: ShellFlavor, context: ShellGuardContext): GitCommandInvocation[];
