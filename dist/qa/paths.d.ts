/** Canonical path containment for QA assets, targets and workspace state. */
/** Lexical and canonical descendant check; symlinks may not escape the root. */
export declare function isInside(root: string, candidate: string): boolean;
/**
 * Resolve a relative path strictly under `root`, rejecting absolute paths,
 * parent escapes, NUL bytes and symlink escapes while returning the same
 * lexical path callers already report.
 */
export declare function resolveInside(root: string, relativePath: string): string | undefined;
