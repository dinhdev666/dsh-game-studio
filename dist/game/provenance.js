import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const OUTPUT_NAME = 'provenance.json';
const SCHEMA = 'dsh-game-provenance/1';
const EXCLUDED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage']);
const MAX_FILES = 5000;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
function resolveTarget(target) {
    let info;
    try {
        info = statSync(target);
    }
    catch {
        throw new Error('game directory does not exist: ' + target);
    }
    if (!info.isDirectory())
        throw new Error('game target is not a directory: ' + target);
    return resolve(target);
}
/** Regular files in deterministic POSIX-path order; symlinks and excluded dirs never enter the hash set. */
function collectFiles(root) {
    const files = [];
    const walk = (dir, relDir) => {
        const entries = readdirSync(dir, { withFileTypes: true });
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            const rel = relDir === '' ? entry.name : relDir + '/' + entry.name;
            if (entry.isSymbolicLink())
                continue;
            if (entry.isDirectory()) {
                if (EXCLUDED_DIRS.has(entry.name))
                    continue;
                walk(join(dir, entry.name), rel);
                continue;
            }
            if (!entry.isFile())
                continue;
            if (rel === OUTPUT_NAME)
                continue;
            files.push(rel);
            if (files.length > MAX_FILES)
                throw new Error('provenance scope exceeds ' + MAX_FILES + ' files');
        }
    };
    walk(root, '');
    files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return files;
}
function hashFiles(root) {
    const files = [];
    let total = 0;
    for (const rel of collectFiles(root)) {
        const content = readFileSync(join(root, rel));
        total += content.length;
        if (total > MAX_TOTAL_BYTES)
            throw new Error('provenance scope exceeds ' + MAX_TOTAL_BYTES + ' bytes');
        files.push({
            path: rel,
            sha256: createHash('sha256').update(content).digest('hex'),
            bytes: content.length,
        });
    }
    return files;
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function issue(code, message) {
    return { code, severity: 'error', path: OUTPUT_NAME, message };
}
function compareExisting(raw, files) {
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        return [issue('PROV001', OUTPUT_NAME + ' is not valid JSON; rewrite it with writeGameProvenance(target, { write: true })')];
    }
    if (!isRecord(parsed) || !Array.isArray(parsed.files)) {
        return [issue('PROV001', OUTPUT_NAME + ' is malformed; rewrite it with writeGameProvenance(target, { write: true })')];
    }
    const keys = Object.keys(parsed);
    if (keys.some((key) => key !== 'schema' && key !== 'algorithm' && key !== 'files')) {
        return [issue('PROV001', OUTPUT_NAME + ' has unknown fields; rewrite it with writeGameProvenance(target, { write: true })')];
    }
    if (parsed.schema !== SCHEMA || parsed.algorithm !== 'sha256') {
        return [issue('PROV001', OUTPUT_NAME + ' uses an unsupported schema or algorithm; expected ' + SCHEMA + ' with sha256')];
    }
    const recorded = new Map();
    for (const entry of parsed.files) {
        if (!isRecord(entry)
            || typeof entry.path !== 'string'
            || entry.path.length === 0
            || entry.path.startsWith('/')
            || entry.path.includes('\\')
            || entry.path.split('/').includes('..')
            || typeof entry.sha256 !== 'string'
            || !/^[0-9a-f]{64}$/u.test(entry.sha256)
            || typeof entry.bytes !== 'number'
            || !Number.isInteger(entry.bytes)
            || entry.bytes < 0
            || Object.keys(entry).some((key) => key !== 'path' && key !== 'sha256' && key !== 'bytes')) {
            return [issue('PROV001', OUTPUT_NAME + ' is malformed; rewrite it with writeGameProvenance(target, { write: true })')];
        }
        if (recorded.has(entry.path)) {
            return [issue('PROV001', OUTPUT_NAME + ' contains duplicate path ' + entry.path + '; rewrite it with writeGameProvenance(target, { write: true })')];
        }
        recorded.set(entry.path, { sha256: entry.sha256, bytes: entry.bytes });
    }
    const issues = [];
    const expected = new Set();
    for (const file of files) {
        expected.add(file.path);
        const hit = recorded.get(file.path);
        if (hit === undefined) {
            issues.push(issue('PROV001', 'Missing from ' + OUTPUT_NAME + ': ' + file.path));
        }
        else if (hit.sha256 !== file.sha256 || hit.bytes !== file.bytes) {
            issues.push(issue('PROV001', 'Hash or size mismatch for ' + file.path));
        }
    }
    for (const path of recorded.keys()) {
        if (!expected.has(path))
            issues.push(issue('PROV001', 'Unexpected file in ' + OUTPUT_NAME + ': ' + path));
    }
    return issues;
}
/**
 * Hash every regular file in a game folder with sha256.
 * Without write:true nothing is written; an existing provenance.json is compared instead.
 * With write:true provenance.json is refreshed atomically.
 */
export function writeGameProvenance(target, options) {
    const root = resolveTarget(target);
    const outputPath = join(root, OUTPUT_NAME);
    const files = hashFiles(root);
    const base = { target: root, file: outputPath, files };
    let existing;
    try {
        existing = lstatSync(outputPath);
    }
    catch {
        existing = undefined;
    }
    if (existing !== undefined && (existing.isSymbolicLink() || !existing.isFile())) {
        return { ...base, ok: false, issues: [issue('PROV002', 'Refusing to read or overwrite non-regular ' + OUTPUT_NAME)] };
    }
    const issues = [];
    if (options?.write === true) {
        const payload = { schema: SCHEMA, algorithm: 'sha256', files };
        const temp = join(root, '.' + OUTPUT_NAME + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp');
        try {
            writeFileSync(temp, JSON.stringify(payload, null, 2) + '\n', { flag: 'wx' });
            renameSync(temp, outputPath);
        }
        catch (error) {
            try {
                unlinkSync(temp);
            }
            catch {
                // Temp file was never created.
            }
            throw error;
        }
    }
    else if (existing !== undefined) {
        issues.push(...compareExisting(readFileSync(outputPath, 'utf8'), files));
    }
    return { ...base, ok: !issues.some((entry) => entry.severity === 'error'), issues };
}
//# sourceMappingURL=provenance.js.map