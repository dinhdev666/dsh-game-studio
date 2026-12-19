import { readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
/** Canonical plugin and workspace identity shared by runtime modules. */
export const STUDIO_ID = 'dsh-game-studio';
export const STUDIO_MARKER = '.dsh/game-studio.json';
export const STUDIO_RULES_RELATIVE = '.dsh/rules';
export const STUDIO_LAUNCHER = '.dsh/scripts/game-studio.mjs';
/** Absolute installed package root, resolved from a compiled module URL. */
export function packageRootFrom(moduleUrl) {
    return join(dirname(fileURLToPath(moduleUrl)), '..');
}
export function studioDirFrom(packageRoot) {
    return join(packageRoot, 'studio');
}
export function skillsDirFrom(packageRoot) {
    return join(packageRoot, 'studio', 'skills');
}
export function toPosixPath(path) {
    return path.split(sep).join('/');
}
/** Raw version string from the installed package manifest, when readable. */
export function packageVersionFrom(packageRoot) {
    try {
        const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
        return typeof manifest.version === 'string' ? manifest.version : undefined;
    }
    catch {
        return undefined;
    }
}
//# sourceMappingURL=paths.js.map