/** Canonical path containment for QA assets, targets and workspace state. */
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
function strictlyInside(root, candidate) {
    const rel = relative(root, candidate);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
/**
 * Resolve a path to its canonical form, appending components that do not exist
 * yet to the canonical form of the deepest existing ancestor.
 */
function canonicalize(path) {
    let existing = resolve(path);
    const trailing = [];
    for (;;) {
        try {
            const real = realpathSync(existing);
            return trailing.length === 0 ? real : resolve(real, ...trailing.reverse());
        }
        catch {
            const parent = dirname(existing);
            if (parent === existing)
                return resolve(path);
            trailing.push(basename(existing));
            existing = parent;
        }
    }
}
function canonicalContains(realRoot, candidate) {
    let existing = candidate;
    const trailing = [];
    for (;;) {
        try {
            const real = realpathSync(existing);
            const full = trailing.length === 0 ? real : resolve(real, ...trailing.reverse());
            return strictlyInside(realRoot, full);
        }
        catch {
            try {
                if (lstatSync(existing).isSymbolicLink())
                    return false;
            }
            catch { /* missing component: continue with the parent */ }
            const parent = dirname(existing);
            if (parent === existing)
                return false;
            trailing.push(basename(existing));
            existing = parent;
        }
    }
}
/** Lexical and canonical descendant check; symlinks may not escape the root. */
export function isInside(root, candidate) {
    if (root.length === 0 || candidate.length === 0 || root.includes('\0') || candidate.includes('\0'))
        return false;
    const lexicalRoot = resolve(root);
    const lexicalCandidate = resolve(candidate);
    if (!strictlyInside(lexicalRoot, lexicalCandidate))
        return false;
    return canonicalContains(canonicalize(lexicalRoot), lexicalCandidate);
}
/**
 * Resolve a relative path strictly under `root`, rejecting absolute paths,
 * parent escapes, NUL bytes and symlink escapes while returning the same
 * lexical path callers already report.
 */
export function resolveInside(root, relativePath) {
    if (relativePath.length === 0 || relativePath.includes('\0') || isAbsolute(relativePath))
        return undefined;
    const lexicalRoot = resolve(root);
    const candidate = resolve(lexicalRoot, relativePath);
    if (!strictlyInside(lexicalRoot, candidate))
        return undefined;
    if (!canonicalContains(canonicalize(lexicalRoot), candidate))
        return undefined;
    return candidate;
}
//# sourceMappingURL=paths.js.map