#!/usr/bin/env node
/**
 * Command-line interface for DSH Game Studio.
 *
 * Commands:
 *   init [--target DIR] [--dry-run] [--refresh] [--json]
 *   status [--target DIR] [--json]
 *   doctor|verify [--target DIR] [--json]
 *   config resolve [--keys a,b] [--root DIR] [--json] [SYSTEM]
 *   config get PATH [--root DIR] [--json]
 *   config validate [--root DIR] [--json]
 *   config explain PATH [--root DIR] [--json]
 *   config resolve-code-root [--root DIR] [--json]
 *   config resolve-test-root [--root DIR] [--json]
 *   config rigor [--root DIR] [--json]
 *   qa static|audit|context|record|validate ...
 */
/** Execute the CLI and return its process exit code. */
export declare function runCli(argv: readonly string[], options?: {
    packageRoot?: string;
}): number;
