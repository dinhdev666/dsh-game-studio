import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
/** Bounded scan keeps checks fast on large game folders. */
const MAX_FILES = 5000;
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_TOTAL_TEXT_BYTES = 16 * 1024 * 1024;
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);
const HTML_EXTENSIONS = new Set(['.html', '.htm']);
const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx']);
const STYLE_EXTENSIONS = new Set(['.css']);
const TEXT_EXTENSIONS = new Set([...HTML_EXTENSIONS, ...SCRIPT_EXTENSIONS, ...STYLE_EXTENSIONS]);
/** Advisory codes promoted to errors under strict mode. */
const ADVISORY_CODES = new Set(['SELFTEST001', 'COVER001']);
const GAME_STATUSES = new Set(['building', 'ready', 'published', 'failed']);
const COVER_PATH = 'assets/cover.png';
const BACKTICK = String.fromCharCode(96);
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
function scanFiles(root) {
    const files = [];
    const seen = new Set();
    let truncated = false;
    // Required contract files are always scanned before the traversal cap applies.
    for (const rel of ['index.html', 'game.json', 'tuning.json', COVER_PATH]) {
        const abs = join(root, ...rel.split('/'));
        try {
            const info = lstatSync(abs);
            if (!info.isFile() || info.isSymbolicLink())
                continue;
            files.push({ path: rel, abs, bytes: info.size });
            seen.add(rel);
        }
        catch {
            // Missing or unreadable contract files are reported by the normal rules.
        }
    }
    const walk = (dir, relDir) => {
        if (files.length >= MAX_FILES) {
            truncated = true;
            return;
        }
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        entries.sort((a, b) => {
            const kind = Number(a.isDirectory()) - Number(b.isDirectory());
            return kind !== 0 ? kind : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
        });
        for (const entry of entries) {
            if (files.length >= MAX_FILES) {
                truncated = true;
                return;
            }
            const rel = relDir === '' ? entry.name : relDir + '/' + entry.name;
            const abs = join(dir, entry.name);
            // Symlinks are never followed, so scanning cannot escape the target.
            if (entry.isSymbolicLink())
                continue;
            if (entry.isDirectory()) {
                if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name))
                    continue;
                walk(abs, rel);
                continue;
            }
            if (!entry.isFile())
                continue;
            try {
                const info = lstatSync(abs);
                if (!info.isFile())
                    continue;
                if (seen.has(rel))
                    continue;
                files.push({ path: rel, abs, bytes: info.size });
                seen.add(rel);
            }
            catch {
                // Unreadable entries are skipped rather than failing the whole check.
            }
        }
    };
    walk(root, '');
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { files, truncated };
}
function readTextFiles(files) {
    const texts = new Map();
    const skipped = [];
    let budget = MAX_TOTAL_TEXT_BYTES;
    for (const file of files) {
        const extension = extname(file.path).toLowerCase();
        if (!TEXT_EXTENSIONS.has(extension))
            continue;
        if (file.bytes > MAX_TEXT_BYTES || file.bytes > budget) {
            skipped.push(file.path);
            continue;
        }
        try {
            const buffer = readFileSync(file.abs);
            if (buffer.includes(0))
                continue;
            texts.set(file.path, buffer.toString('utf8'));
            budget -= buffer.length;
        }
        catch {
            skipped.push(file.path);
        }
    }
    return { texts, skipped };
}
/** Remove line and block comments while leaving string literals intact (best effort). */
function stripComments(source) {
    let out = '';
    let i = 0;
    while (i < source.length) {
        const char = source[i];
        const next = source[i + 1];
        if (char === '"' || char === "'" || char === BACKTICK) {
            const quote = char;
            out += char;
            i++;
            while (i < source.length) {
                const inner = source[i];
                out += inner;
                if (inner === '\\') {
                    if (i + 1 < source.length)
                        out += source[i + 1];
                    i += 2;
                    continue;
                }
                i++;
                if (inner === quote)
                    break;
            }
            continue;
        }
        if (char === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n')
                i++;
            continue;
        }
        if (char === '/' && next === '*') {
            i += 2;
            while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
                if (source[i] === '\n')
                    out += '\n';
                i++;
            }
            i += 2;
            out += ' ';
            continue;
        }
        out += char;
        i++;
    }
    return out;
}
function stripHtmlComments(html) {
    return html.replace(/<!--[\s\S]*?-->/g, ' ');
}
/** Remove raw script/style bodies before tag and attribute extraction. */
function maskRawTextElements(html) {
    return html.replace(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (_match, tag, attributes) => `<${tag}${attributes}></${tag}>`);
}
// Tokens are assembled at runtime so this file never matches its own rules.
const AD_HOSTS = ['wx', 'tt', 'qq', 'ks', 'my'];
const REWARDED_FACTORY = 'create' + 'RewardedVideoAd';
const AD_PATTERNS = [
    ...AD_HOSTS.map((host) => ({ label: host + '.' + REWARDED_FACTORY, pattern: new RegExp('\\b' + host + '\\s*\\.\\s*' + REWARDED_FACTORY + '\\b') })),
    { label: 'sud.*', pattern: /\bsud\s*\.\s*[A-Za-z_$]/ },
    { label: 'Poki' + 'SDK', pattern: new RegExp('\\b' + 'Poki' + 'SDK' + '\\b') },
    { label: 'Crazy' + 'Games', pattern: new RegExp('\\b' + 'Crazy' + 'Games' + '\\b') },
    { label: 'bridge.' + 'advertisement', pattern: /\bbridge\s*\.\s*advertisement\b/ },
];
const SHOW_REWARDED_PATTERN = new RegExp('\\b' + 'show' + 'Rewarded' + '\\s*\\(');
const REWARDED_GUARD_PATTERN = /\brewarded\s*===\s*true\b|\brewarded\s*!==\s*true\b/;
const LIFECYCLE_PATTERN = new RegExp('\\b' + 'OpenDesign' + 'GameSDK' + '\\b|\\bsdk\\s*\\.\\s*lifecycle\\b');
const GAMEPLAY_START_PATTERN = /\bgameplayStart\b/;
const GAMEPLAY_STOP_PATTERN = /\bgameplayStop\b/;
const OM_MARKER = '__om' + 'Game';
const SELF_TEST_MARKER = 'runSelf' + 'Tests';
const EXTERNAL_IMPORT_PATTERN = /\b(?:import|export)\b[^;\n]*?\bfrom\s*['"]((?:https?:)?\/\/[^'"\s]+)|\bimport\s*\(\s*['"]((?:https?:)?\/\/[^'"\s]+)|\bimport\s*['"]((?:https?:)?\/\/[^'"\s]+)/;
const CSS_REMOTE_PATTERN = /@import\s+(?:url\(\s*)?['"]?((?:https?:)?\/\/[^'")\s]+)|url\(\s*['"]?((?:https?:)?\/\/[^'")\s]+)/giu;
function remoteImportUrls(source) {
    const urls = [];
    for (const match of source.matchAll(new RegExp(EXTERNAL_IMPORT_PATTERN.source, 'g'))) {
        urls.push(match[1] ?? match[2] ?? match[3] ?? match[0]);
    }
    return urls;
}
function remoteCssUrls(source) {
    const urls = [];
    for (const match of source.matchAll(CSS_REMOTE_PATTERN)) {
        const url = match[1] ?? match[2];
        if (url !== undefined)
            urls.push(url);
    }
    return urls;
}
function classifyReference(raw) {
    const value = raw.trim().replace(/&amp;/g, '&');
    if (value === '' || value.startsWith('#') || value.startsWith('?'))
        return { kind: 'skip', value };
    if (/^(?:data|mailto|javascript|tel|blob|about):/i.test(value))
        return { kind: 'skip', value };
    if (/^https?:\/\//i.test(value) || value.startsWith('//'))
        return { kind: 'external', value };
    if (value.startsWith('/'))
        return { kind: 'root', value };
    if (/^[a-z][a-z0-9+.-]*:/i.test(value))
        return { kind: 'skip', value };
    const bare = value.split(/[?#]/, 1)[0] ?? '';
    if (bare === '')
        return { kind: 'skip', value };
    let decoded = bare;
    try {
        decoded = decodeURIComponent(bare);
    }
    catch {
        // Keep the raw path when percent-decoding fails.
    }
    return { kind: 'local', value: decoded };
}
function checkLocalReference(root, rootReal, htmlPath, ref) {
    const candidate = resolve(dirname(join(root, htmlPath)), ref);
    const prefix = root.endsWith(sep) ? root : root + sep;
    if (candidate !== root && !candidate.startsWith(prefix))
        return 'escape';
    if (!existsSync(candidate))
        return 'missing';
    let info;
    try {
        info = statSync(candidate);
    }
    catch {
        return 'missing';
    }
    if (!info.isFile())
        return 'not-file';
    try {
        const real = realpathSync(candidate);
        const realPrefix = rootReal.endsWith(sep) ? rootReal : rootReal + sep;
        if (real !== rootReal && !real.startsWith(realPrefix))
            return 'escape';
    }
    catch {
        return 'missing';
    }
    return 'ok';
}
function extractAttributes(html) {
    const attributes = [];
    const tagPattern = /<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
    const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    for (const tagMatch of html.matchAll(tagPattern)) {
        const tag = (tagMatch[1] ?? '').toLowerCase();
        const body = tagMatch[2] ?? '';
        for (const attrMatch of body.matchAll(attributePattern)) {
            const name = (attrMatch[1] ?? '').toLowerCase();
            if (name !== 'src' && name !== 'href' && name !== 'poster')
                continue;
            const value = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
            attributes.push({ tag, name, value });
        }
    }
    return attributes;
}
function parseJsonFile(abs) {
    try {
        return { ok: true, value: JSON.parse(readFileSync(abs, 'utf8')) };
    }
    catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** Verify a game folder for offline safety, ad compliance, self-test contract and metadata. */
export function checkGameDirectory(target, options) {
    const root = resolveTarget(target);
    const rootReal = realpathSync(root);
    const scan = scanFiles(root);
    const files = scan.files;
    const { texts, skipped } = readTextFiles(files);
    const issues = [];
    const strict = options?.strict === true;
    const add = (code, severity, path, message) => {
        issues.push({ code, severity: strict && ADVISORY_CODES.has(code) ? 'error' : severity, path, message });
    };
    if (scan.truncated) {
        add('SCAN001', 'error', '.', 'file scan stopped at ' + MAX_FILES + ' files; remaining files were not checked');
    }
    if (skipped.length > 0) {
        add('SCAN001', 'error', '.', 'text scan skipped ' + skipped.length + ' file(s) over the per-file or total size budget: ' + skipped.slice(0, 5).join(', ') + (skipped.length > 5 ? ', ...' : ''));
    }
    const indexPresent = files.some((file) => file.path === 'index.html');
    if (!indexPresent)
        add('GAME001', 'error', 'index.html', 'index.html is missing from the game root');
    for (const [path, content] of texts) {
        const extension = extname(path).toLowerCase();
        if (!HTML_EXTENSIONS.has(extension))
            continue;
        const visible = stripHtmlComments(content);
        for (const attribute of extractAttributes(maskRawTextElements(visible))) {
            const ref = classifyReference(attribute.value);
            if (ref.kind === 'skip')
                continue;
            const isAnchor = attribute.tag === 'a' || attribute.tag === 'area';
            if (ref.kind === 'external') {
                if (isAnchor)
                    continue;
                if (attribute.tag === 'script') {
                    add('OFFLINE001', 'error', path, 'External dependency ' + ref.value + ' blocks offline play; bundle it locally');
                }
                else {
                    add('OFFLINE001', 'warning', path, 'External dependency ' + ref.value + ' may fail offline; bundle it locally');
                }
                continue;
            }
            if (ref.kind === 'root') {
                if (!isAnchor)
                    add('ASSET001', 'warning', path, 'Root-relative reference ' + ref.value + ' cannot be verified inside the game folder');
                continue;
            }
            const status = checkLocalReference(root, rootReal, path, ref.value);
            if (status === 'ok')
                continue;
            const reason = status === 'missing' ? 'does not resolve to an existing file' : status === 'escape' ? 'escapes the game directory' : 'is not a regular file';
            add('ASSET001', 'error', path, 'Local reference ' + ref.value + ' ' + reason);
        }
        for (const script of visible.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
            const inline = script[1] ?? '';
            for (const url of remoteImportUrls(inline)) {
                add('OFFLINE001', 'error', path, 'External module import ' + url.slice(0, 120) + ' blocks offline play; bundle it locally');
            }
        }
    }
    for (const [path, content] of texts) {
        const extension = extname(path).toLowerCase();
        if (SCRIPT_EXTENSIONS.has(extension)) {
            const stripped = stripComments(content);
            for (const url of remoteImportUrls(stripped)) {
                add('OFFLINE001', 'error', path, 'External module import ' + url.slice(0, 120) + ' blocks offline play; bundle it locally');
            }
        }
        if (STYLE_EXTENSIONS.has(extension)) {
            const stripped = content.replace(/\/\*[\s\S]*?\*\//g, ' ');
            for (const url of remoteCssUrls(stripped)) {
                add('OFFLINE001', 'warning', path, 'External dependency ' + url.slice(0, 120) + ' may fail offline; bundle it locally');
            }
        }
        if (!SCRIPT_EXTENSIONS.has(extension) && !HTML_EXTENSIONS.has(extension))
            continue;
        const stripped = stripComments(HTML_EXTENSIONS.has(extension) ? stripHtmlComments(content) : content);
        for (const { label, pattern } of AD_PATTERNS) {
            if (!pattern.test(stripped))
                continue;
            add('AD001', 'error', path, 'Direct ad-channel call ' + label + ' bypasses the host ad bridge; route rewarded ads through the studio adapter');
        }
        if (SHOW_REWARDED_PATTERN.test(stripped) && !REWARDED_GUARD_PATTERN.test(stripped)) {
            add('AD002', 'warning', path, 'Rewarded ad call needs a result.rewarded === true check before granting the reward');
        }
        if (LIFECYCLE_PATTERN.test(stripped) && (!GAMEPLAY_START_PATTERN.test(stripped) || !GAMEPLAY_STOP_PATTERN.test(stripped))) {
            add('AD004', 'warning', path, 'Lifecycle integration must call gameplayStart and gameplayStop so host overlays can pause gameplay');
        }
    }
    let hasOmMarker = false;
    let omPath = '';
    let hasSelfTest = false;
    for (const [path, content] of texts) {
        if (content.includes(OM_MARKER)) {
            hasOmMarker = true;
            if (omPath === '')
                omPath = path;
        }
        if (content.includes(SELF_TEST_MARKER))
            hasSelfTest = true;
    }
    if (hasOmMarker && !hasSelfTest) {
        add('SELFTEST002', 'warning', omPath, 'window.' + OM_MARKER + ' is exposed without ' + SELF_TEST_MARKER + '(); add window.' + OM_MARKER + '.' + SELF_TEST_MARKER + '() so the runner can verify gameplay');
    }
    if (indexPresent && !hasOmMarker && !hasSelfTest) {
        add('SELFTEST001', 'warning', 'index.html', 'Add window.' + OM_MARKER + '.' + SELF_TEST_MARKER + '() so the runner can verify gameplay');
    }
    if (indexPresent && !files.some((file) => file.path === COVER_PATH)) {
        add('COVER001', 'warning', COVER_PATH, 'Add ' + COVER_PATH + ' for runner and storefront cover art');
    }
    const gameJson = files.find((file) => file.path === 'game.json');
    if (gameJson !== undefined) {
        const parsed = parseJsonFile(gameJson.abs);
        if (!parsed.ok) {
            add('GAMEJSON001', 'error', 'game.json', 'game.json is not valid JSON: ' + parsed.message);
        }
        else if (!isRecord(parsed.value)) {
            add('GAMEJSON001', 'error', 'game.json', 'game.json must contain a JSON object');
        }
        else {
            const game = parsed.value;
            const status = game.status;
            if (status === undefined) {
                add('GAMEJSON001', 'warning', 'game.json', 'game.json is missing status (building|ready|published|failed)');
            }
            else if (typeof status !== 'string' || !GAME_STATUSES.has(status)) {
                add('GAMEJSON001', 'error', 'game.json', 'game.json status must be building|ready|published|failed');
            }
            else if (status === 'ready' || status === 'published') {
                if (typeof game.title !== 'string' || game.title.trim() === '') {
                    add('GAMEJSON001', 'warning', 'game.json', 'A ' + status + ' game.json needs a non-empty title');
                }
                if (!files.some((file) => file.path === COVER_PATH)) {
                    add('GAMEJSON001', 'warning', 'game.json', 'A ' + status + ' game.json needs ' + COVER_PATH);
                }
            }
        }
    }
    const tuningJson = files.find((file) => file.path === 'tuning.json');
    if (tuningJson !== undefined) {
        const parsed = parseJsonFile(tuningJson.abs);
        if (!parsed.ok) {
            add('TUNING001', 'warning', 'tuning.json', 'tuning.json is not valid JSON: ' + parsed.message);
        }
        else if (!isRecord(parsed.value)) {
            add('TUNING001', 'warning', 'tuning.json', 'tuning.json must contain a JSON object');
        }
        else {
            for (const [key, value] of Object.entries(parsed.value)) {
                if (typeof value === 'number' && Number.isFinite(value))
                    continue;
                if (isRecord(value)) {
                    const keys = ['default', 'value', 'min', 'max'];
                    const present = keys.filter((name) => value[name] !== undefined);
                    if (present.length > 0 && present.every((name) => typeof value[name] === 'number' && Number.isFinite(value[name])))
                        continue;
                }
                add('TUNING001', 'warning', 'tuning.json', 'tuning.json entry ' + key + ' must be a finite number or an object with finite numeric default/value/min/max');
            }
        }
    }
    return {
        target: root,
        ok: !issues.some((issue) => issue.severity === 'error'),
        checkedFiles: files.length,
        scanComplete: !scan.truncated && skipped.length === 0,
        skippedFiles: skipped.length,
        issues,
    };
}
//# sourceMappingURL=check.js.map