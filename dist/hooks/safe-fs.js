/**
 * Symlink-safe file helpers for automatic workspace bookkeeping.
 *
 * Callers pass workspace-relative POSIX paths. Every existing path component
 * is checked with lstat and rejected when it is a symlink, so automatic logs
 * and hash files cannot be redirected outside the workspace.
 */
import { closeSync, constants as fsConstants, lstatSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync, } from 'node:fs';
import { basename, dirname, join } from 'node:path';
let temporaryCounter = 0;
function segmentsOf(relativePath) {
    const segments = relativePath.split('/');
    if (segments.length === 0 || segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..' || segment.includes('\\') || segment.includes(':'))) {
        throw new Error(`unsafe workspace-relative path: ${relativePath}`);
    }
    return segments;
}
function lstatOptional(path) {
    try {
        return lstatSync(path);
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return undefined;
        throw error;
    }
}
function existingComponent(path) {
    const info = lstatOptional(path);
    if (info?.isSymbolicLink() === true)
        throw new Error(`refusing to write through symlink: ${path}`);
    return info;
}
/** Resolve a workspace-relative target after rejecting symlinked components. */
export function safePathUnder(root, relativePath, kind) {
    const segments = segmentsOf(relativePath);
    let current = root;
    for (let index = 0; index < segments.length; index += 1) {
        current = join(current, segments[index]);
        const info = existingComponent(current);
        if (info === undefined)
            continue;
        const last = index === segments.length - 1;
        if (!last && !info.isDirectory())
            throw new Error(`path component is not a directory: ${current}`);
        if (last && kind === 'file' && !info.isFile())
            throw new Error(`target is not a regular file: ${current}`);
        if (last && kind === 'dir' && !info.isDirectory())
            throw new Error(`target is not a directory: ${current}`);
    }
    return current;
}
/** Create a workspace-relative directory tree without following symlinks. */
export function ensureSafeDirectoryUnder(root, relativeDir) {
    const segments = segmentsOf(relativeDir);
    let current = root;
    for (const segment of segments) {
        current = join(current, segment);
        const info = existingComponent(current);
        if (info === undefined)
            mkdirSync(current);
        else if (!info.isDirectory())
            throw new Error(`path component is not a directory: ${current}`);
    }
    return current;
}
/** Append UTF-8 text to a workspace-relative regular file without following symlinks. */
export function safeAppendUnder(root, relativePath, content, mode = 0o644) {
    const target = safePathUnder(root, relativePath, 'file');
    const parent = dirname(relativePath);
    if (parent !== '.')
        ensureSafeDirectoryUnder(root, parent.split('\\').join('/'));
    const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND | (fsConstants.O_NOFOLLOW ?? 0);
    const descriptor = openSync(target, flags, mode);
    try {
        writeSync(descriptor, content, null, 'utf8');
    }
    finally {
        closeSync(descriptor);
    }
    return target;
}
/** Atomically replace a workspace-relative regular file without following symlinks. */
export function safeWriteUnder(root, relativePath, content, mode = 0o644) {
    const target = safePathUnder(root, relativePath, 'file');
    const parent = dirname(relativePath);
    if (parent !== '.')
        ensureSafeDirectoryUnder(root, parent.split('\\').join('/'));
    temporaryCounter += 1;
    const temp = join(dirname(target), `.${basename(target)}.tmp-${process.pid}-${temporaryCounter}`);
    let descriptor;
    try {
        descriptor = openSync(temp, 'wx', mode);
        writeSync(descriptor, content, null, 'utf8');
        closeSync(descriptor);
        descriptor = undefined;
        safePathUnder(root, relativePath, 'file');
        renameSync(temp, target);
    }
    catch (error) {
        if (descriptor !== undefined) {
            try {
                closeSync(descriptor);
            }
            catch { /* best effort */ }
        }
        try {
            unlinkSync(temp);
        }
        catch { /* missing temp is fine */ }
        throw error;
    }
    return target;
}
//# sourceMappingURL=safe-fs.js.map