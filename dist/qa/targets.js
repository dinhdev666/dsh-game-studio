/** Target discovery and document parsing for skills and role cards. */
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { TextDecoder } from 'node:util';
import { isValidQaTargetName, resolveInside, toPosix } from './assets.js';
import { QA_LIMITS } from './limits.js';
function unquote(raw) {
    const value = raw.trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
        return value.slice(1, -1);
    }
    return value;
}
/** Parse top-level frontmatter fields; nested metadata is intentionally opaque. */
export function parseFrontmatter(text) {
    const lines = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n').split('\n');
    if (lines[0] !== '---') {
        return { present: false, closed: false, body: lines.join('\n'), bodyStartLine: 1, keys: new Map(), duplicateKeys: [], invalidLines: [] };
    }
    let close = -1;
    for (let index = 1; index < lines.length; index += 1) {
        if (lines[index] === '---') {
            close = index;
            break;
        }
    }
    if (close < 0) {
        return { present: true, closed: false, body: '', bodyStartLine: lines.length + 1, keys: new Map(), duplicateKeys: [], invalidLines: [] };
    }
    const keys = new Map();
    const duplicates = [];
    const invalid = [];
    for (let index = 1; index < close; index += 1) {
        const line = lines[index] ?? '';
        if (line.trim() === '' || line.trimStart().startsWith('#') || /^[ \t]/u.test(line) || line.startsWith('- '))
            continue;
        const colon = line.indexOf(':');
        if (colon <= 0) {
            invalid.push(index + 1);
            continue;
        }
        const key = line.slice(0, colon).trim();
        const value = line.slice(colon + 1).trim();
        if (!/^[A-Za-z0-9_-]+$/u.test(key)) {
            invalid.push(index + 1);
            continue;
        }
        if (keys.has(key))
            duplicates.push(key);
        keys.set(key, value);
    }
    const body = lines.slice(close + 1).join('\n');
    return { present: true, closed: true, body, bodyStartLine: close + 2, keys, duplicateKeys: duplicates, invalidLines: invalid };
}
export function frontmatterValue(frontmatter, key) {
    const value = frontmatter.keys.get(key);
    return value === undefined ? undefined : unquote(value);
}
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
function decodeUtf8Text(buffer) {
    if (buffer.includes(0))
        return undefined;
    try {
        return utf8Decoder.decode(buffer);
    }
    catch {
        return undefined;
    }
}
/** Resolve one skill, including every regular Markdown file under references/. */
export function readSkillTarget(skillsDir, name) {
    if (!isValidQaTargetName(name))
        return undefined;
    const skillDir = resolveInside(skillsDir, name);
    if (skillDir === undefined)
        return undefined;
    const skillPath = resolveInside(skillDir, 'SKILL.md');
    if (skillPath === undefined)
        return undefined;
    let skillStat;
    try {
        skillStat = statSync(skillPath);
    }
    catch {
        return undefined;
    }
    if (!skillStat.isFile())
        return undefined;
    if (skillStat.size > QA_LIMITS.skillFileBytes) {
        throw new Error(`skill '${name}' SKILL.md is ${skillStat.size} bytes, exceeding the ${QA_LIMITS.skillFileBytes}-byte limit`);
    }
    const references = [];
    const issues = [];
    const referencesDir = join(skillDir, 'references');
    let rootStat;
    try {
        rootStat = lstatSync(referencesDir);
    }
    catch {
        rootStat = undefined;
    }
    if (rootStat !== undefined && rootStat.isSymbolicLink()) {
        issues.push({
            path: referencesDir, relativePath: 'references', kind: 'symlink', severity: 'error',
            message: 'references is a symbolic link and was not followed',
        });
    }
    else if (rootStat !== undefined && !rootStat.isDirectory()) {
        issues.push({
            path: referencesDir, relativePath: 'references', kind: 'non-regular', severity: 'error',
            message: 'references is not a directory and was not read',
        });
    }
    else if (rootStat !== undefined) {
        let totalBytes = 0;
        const walk = (directory) => {
            let entries;
            try {
                entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
            }
            catch (error) {
                const rel = toPosix(relative(skillDir, directory));
                issues.push({
                    path: directory, relativePath: rel, kind: 'unreadable-directory', severity: 'error',
                    message: `cannot read directory: ${error instanceof Error ? error.message : String(error)}`,
                });
                return;
            }
            for (const entry of entries) {
                const full = join(directory, entry.name);
                const rel = toPosix(relative(skillDir, full));
                if (entry.isSymbolicLink()) {
                    issues.push({ path: full, relativePath: rel, kind: 'symlink', severity: 'error', message: 'symbolic link was not followed' });
                    continue;
                }
                if (entry.isDirectory()) {
                    walk(full);
                    continue;
                }
                if (!entry.isFile()) {
                    issues.push({ path: full, relativePath: rel, kind: 'non-regular', severity: 'error', message: 'not a regular file or directory and was not read' });
                    continue;
                }
                if (!entry.name.toLowerCase().endsWith('.md')) {
                    issues.push({ path: full, relativePath: rel, kind: 'non-markdown', severity: 'skipped', message: 'non-Markdown asset skipped' });
                    continue;
                }
                let size;
                try {
                    size = statSync(full).size;
                }
                catch (error) {
                    issues.push({ path: full, relativePath: rel, kind: 'unreadable', severity: 'error', message: `cannot read file: ${error instanceof Error ? error.message : String(error)}` });
                    continue;
                }
                if (size > QA_LIMITS.referenceFileBytes) {
                    issues.push({
                        path: full, relativePath: rel, kind: 'oversized', severity: 'error',
                        message: `oversized reference: ${size} bytes exceeds the ${QA_LIMITS.referenceFileBytes}-byte per-file limit`,
                    });
                    continue;
                }
                if (totalBytes + size > QA_LIMITS.referencesTotalBytes) {
                    issues.push({
                        path: full, relativePath: rel, kind: 'oversized', severity: 'error',
                        message: `reference skipped: ${size} bytes would exceed the ${QA_LIMITS.referencesTotalBytes}-byte total reference budget`,
                    });
                    continue;
                }
                let buffer;
                try {
                    buffer = readFileSync(full);
                }
                catch (error) {
                    issues.push({ path: full, relativePath: rel, kind: 'unreadable', severity: 'error', message: `cannot read file: ${error instanceof Error ? error.message : String(error)}` });
                    continue;
                }
                const content = decodeUtf8Text(buffer);
                if (content === undefined) {
                    issues.push({ path: full, relativePath: rel, kind: 'binary', severity: 'error', message: 'binary or non-UTF-8 content is not a readable Markdown reference' });
                    continue;
                }
                totalBytes += buffer.length;
                references.push({ path: full, relativePath: rel, content });
            }
        };
        walk(referencesDir);
    }
    return { name, skillPath, references, issues };
}
export function readAgentTarget(agentsDir, name) {
    if (!isValidQaTargetName(name))
        return undefined;
    const path = resolveInside(agentsDir, `${name}.md`);
    if (path === undefined)
        return undefined;
    let stat;
    try {
        stat = statSync(path);
    }
    catch {
        return undefined;
    }
    if (!stat.isFile())
        return undefined;
    if (stat.size > QA_LIMITS.skillFileBytes) {
        throw new Error(`role card '${name}' is ${stat.size} bytes, exceeding the ${QA_LIMITS.skillFileBytes}-byte limit`);
    }
    return { name, path };
}
export function listSkillNames(skillsDir) {
    if (!existsSync(skillsDir))
        return [];
    try {
        return readdirSync(skillsDir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && existsSync(join(skillsDir, entry.name, 'SKILL.md')))
            .map((entry) => entry.name)
            .sort((a, b) => a.localeCompare(b));
    }
    catch {
        return [];
    }
}
/** Every folder under skills/, including a broken folder with no readable SKILL.md. */
export function listSkillDirectoryNames(skillsDir) {
    if (!existsSync(skillsDir))
        return [];
    try {
        return readdirSync(skillsDir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort((a, b) => a.localeCompare(b));
    }
    catch {
        return [];
    }
}
export function listAgentNames(agentsDir) {
    if (!existsSync(agentsDir))
        return [];
    try {
        return readdirSync(agentsDir, { withFileTypes: true })
            .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
            .map((entry) => basename(entry.name, '.md'))
            .sort((a, b) => a.localeCompare(b));
    }
    catch {
        return [];
    }
}
export function targetRootLabel(scope) {
    return scope === 'workspace' ? '.dsh' : 'studio';
}
//# sourceMappingURL=targets.js.map