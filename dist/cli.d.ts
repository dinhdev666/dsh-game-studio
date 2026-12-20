#!/usr/bin/env node
/**
 * Command-line interface for DSH Game Studio.
 *
 * Commands:
 *   init [--target DIR] [--dry-run] [--refresh] [--json]
 *   status [--target DIR] [--json]
 *   config resolve [--keys a,b] [--root DIR] [SYSTEM]
 *   config get PATH [--root DIR]
 *   config resolve-code-root [--root DIR]
 *   config resolve-test-root [--root DIR]
 *   config rigor [--root DIR]
 *   qa static|audit|context|record|validate ...
 */
/** Execute the CLI and return its process exit code. */
export declare function runCli(argv: readonly string[], options?: {
    packageRoot?: string;
}): number;
