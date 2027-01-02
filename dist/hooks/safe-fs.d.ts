/**
 * Symlink-safe file helpers for automatic workspace bookkeeping.
 *
 * Callers pass workspace-relative POSIX paths. Every existing path component
 * is checked with lstat and rejected when it is a symlink, so automatic logs
 * and hash files cannot be redirected outside the workspace.
 */
/** Resolve a workspace-relative target after rejecting symlinked components. */
export declare function safePathUnder(root: string, relativePath: string, kind: 'file' | 'dir'): string;
/** Create a workspace-relative directory tree without following symlinks. */
export declare function ensureSafeDirectoryUnder(root: string, relativeDir: string): string;
/** Append UTF-8 text to a workspace-relative regular file without following symlinks. */
export declare function safeAppendUnder(root: string, relativePath: string, content: string, mode?: number): string;
/** Atomically replace a workspace-relative regular file without following symlinks. */
export declare function safeWriteUnder(root: string, relativePath: string, content: string, mode?: number): string;
