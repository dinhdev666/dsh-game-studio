/**
 * Shared argument parser for the root and QA command-line adapters.
 *
 * Options may be written as `--name value` or `--name=value`. A separate
 * value that looks like another long option is rejected, while an explicit
 * `--name=--value` remains available for unusual paths. `--` ends option
 * parsing so positional values may begin with dashes.
 */
export declare class CliUsageError extends Error {
}
export interface ParsedCliArguments {
    readonly positionals: string[];
    readonly values: Map<string, string>;
    readonly switches: Set<string>;
}
/** Parse argv for one command, rejecting unknown flags and missing values. */
export declare function parseCliArguments(argv: readonly string[], valueFlags: ReadonlySet<string>, switchFlags: ReadonlySet<string>, optionalValueFlags?: ReadonlySet<string>): ParsedCliArguments;
