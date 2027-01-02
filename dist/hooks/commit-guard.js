/**
 * Native commit validation.
 *
 * Mirrors the upstream commit hook without Python or shell helpers: invalid
 * staged data JSON blocks the commit before dispatch; design-section,
 * hardcoded-value and TODO-owner observations are returned to be appended
 * after the commit tool runs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { readEngineTable, resolveCodeRoot } from '../config/engine.js';
import { resolveSetting } from '../config/studio-config.js';
import { cachedStudioConfig } from './config-cache.js';
import { findGitCommandInvocations } from './shell.js';
import { canonicalPath, relativeWithin } from './workspace.js';
const DATA_JSON = /^(?:.*\/)?(?:assets|Assets|Content)\/(?:.*\/)?[Dd]ata\/.*\.[Jj][Ss][Oo][Nn]$/u;
const SOURCE_EXT = /\.(?:gd|cs|cpp|cc|hpp|h|c|py|js|ts|rs|java|kt|lua|gdshader|shader|hlsl)$/iu;
const CODE_EXT = /\.(?:gd|cs|cpp|cc|hpp|h|c|py|js|ts|rs|java|kt|lua)$/iu;
const EXCLUDED_GDD = /\/(?:game-concept|systems-index|game-pillars|gdd-cross-review-[^/]*|gameplay-tags|fixture-swap-ledger|entity-registry|sound-bible)\.md$/u;
const CODE_ROOT_SKIP = new Set(['.dsh', '.claude', '.git', 'production', 'design', 'docs', 'tests', 'tools', 'studio-tests', 'prototypes', 'node_modules', 'dist', '.godot', '.venv', 'venv', '__pycache__']);
const MAX_COMMIT_SCAN_BYTES = 1024 * 1024;
const COMMIT_SCAN_MAX_BUFFER = 64 * 1024 * 1024;
function runGit(cwd, args) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 8000 });
    if (result.error !== undefined || result.status !== 0)
        return { ok: false, stdout: '' };
    return { ok: true, stdout: result.stdout };
}
function runGitBuffer(cwd, args, input) {
    const result = spawnSync('git', args, {
        cwd,
        ...(input === undefined ? {} : { input }),
        maxBuffer: COMMIT_SCAN_MAX_BUFFER,
        timeout: 8000,
    });
    if (result.error !== undefined || result.status !== 0 || result.stdout === null)
        return { ok: false, stdout: Buffer.alloc(0) };
    return { ok: true, stdout: result.stdout };
}
function nulList(stdout) {
    return stdout.split('\0').map((item) => item.replace(/\r$/u, '')).filter((item) => item.length > 0);
}
const SHORT_WITH_ATTACHED_VALUE = new Set(['m', 'F', 'C', 'c', 't']);
const SHORT_WITH_OPTIONAL_VALUE = new Set(['S', 'u']);
function parseCommitArgs(args) {
    let all = false;
    let include = false;
    const pathspecs = [];
    let afterDoubleDash = false;
    let pathspecFromFile;
    let pathspecNul = false;
    let unreadablePathspec = false;
    const withValue = new Set(['-m', '--message', '-F', '--file', '-C', '--reuse-message', '-c', '--reedit-message', '-t', '--template', '--author', '--date', '--cleanup', '--fixup', '--squash', '--trailer']);
    for (let index = 0; index < args.length; index += 1) {
        const token = args[index];
        if (token === undefined)
            break;
        if (token.dynamic)
            continue;
        const value = token.value;
        if (afterDoubleDash) {
            pathspecs.push(value);
            continue;
        }
        if (value === '--') {
            afterDoubleDash = true;
            continue;
        }
        if (value === '--all') {
            all = true;
            continue;
        }
        if (value === '--include') {
            include = true;
            continue;
        }
        const longName = value.includes('=') ? value.slice(0, value.indexOf('=')) : value;
        const isPathspecFromFile = longName.startsWith('--pathspec-fr') && '--pathspec-from-file'.startsWith(longName);
        const isPathspecFileNul = longName.startsWith('--pathspec-fi') && '--pathspec-file-nul'.startsWith(longName);
        if (isPathspecFromFile) {
            const equals = value.indexOf('=');
            if (equals === -1) {
                const next = args[index + 1];
                if (next === undefined || next.dynamic || next.value.length === 0)
                    unreadablePathspec = true;
                else {
                    pathspecFromFile = next.value;
                    index += 1;
                }
            }
            else {
                const file = value.slice(equals + 1);
                if (file.length === 0)
                    unreadablePathspec = true;
                else
                    pathspecFromFile = file;
            }
            continue;
        }
        if (isPathspecFileNul && !value.includes('=')) {
            pathspecNul = true;
            continue;
        }
        if (withValue.has(value)) {
            index += 1;
            continue;
        }
        if (value.startsWith('--')) {
            if (value.includes('='))
                continue;
            continue;
        }
        if (value.startsWith('-') && value.length > 1) {
            const flags = value.slice(1);
            for (let offset = 0; offset < flags.length; offset += 1) {
                const flag = flags[offset] ?? '';
                if (flag === 'a')
                    all = true;
                else if (flag === 'i')
                    include = true;
                else if (SHORT_WITH_ATTACHED_VALUE.has(flag)) {
                    // A value-taking short option consumes the next token only when it
                    // ends the cluster with no attached value (`-m msg` vs `-m"msg"`).
                    if (offset === flags.length - 1)
                        index += 1;
                    break;
                }
                else if (SHORT_WITH_OPTIONAL_VALUE.has(flag)) {
                    break;
                }
            }
            continue;
        }
        pathspecs.push(value);
    }
    return {
        all,
        include,
        pathspecs,
        ...(pathspecFromFile === undefined ? {} : { pathspecFromFile }),
        pathspecNul,
        unreadablePathspec,
    };
}
function inCodeRoot(relativePath, codeRoot) {
    if (codeRoot === '.') {
        const top = relativePath.split('/')[0] ?? '';
        return !CODE_ROOT_SKIP.has(top);
    }
    const normalized = codeRoot.replace(/\/$/u, '');
    return relativePath === normalized || relativePath.startsWith(`${normalized}/`);
}
function diffNames(topLevel, args) {
    const result = runGit(topLevel, ['diff', '--name-only', '--diff-filter=ACMR', '-z', ...args]);
    return result.ok ? nulList(result.stdout) : undefined;
}
function changedSinceHead(topLevel, pathspecs = []) {
    const scope = pathspecs.length === 0 ? [] : ['--', ...pathspecs];
    const againstHead = diffNames(topLevel, ['HEAD', ...scope]);
    if (againstHead !== undefined)
        return againstHead;
    // A repository with no commits yet has no HEAD; union staged and unstaged changes.
    const cached = diffNames(topLevel, ['--cached', ...scope]);
    const worktree = diffNames(topLevel, scope);
    if (cached === undefined && worktree === undefined)
        return undefined;
    return [...new Set([...(cached ?? []), ...(worktree ?? [])])];
}
function selectCommitFiles(workspace, invocation) {
    const cwd = invocation.cwd ?? workspace.root;
    const top = runGit(cwd, ['rev-parse', '--show-toplevel']);
    if (!top.ok)
        return undefined;
    const topLevel = canonicalPath(top.stdout.trim());
    const project = canonicalPath(workspace.root);
    const workspaceInRepo = relativeWithin(topLevel, project);
    const repoInWorkspace = relativeWithin(project, topLevel);
    if (workspaceInRepo === undefined && repoInWorkspace === undefined)
        return undefined;
    const repoPrefix = workspaceInRepo === undefined || workspaceInRepo.length === 0 ? '' : `${workspaceInRepo}/`;
    const workspacePrefix = workspaceInRepo !== undefined || repoInWorkspace === undefined || repoInWorkspace.length === 0
        ? ''
        : `${repoInWorkspace}/`;
    const files = new Map();
    const add = (repoPath, mode) => {
        if (repoPrefix.length > 0 && !repoPath.startsWith(repoPrefix))
            return;
        const insideRepo = repoPrefix.length > 0 ? repoPath.slice(repoPrefix.length) : repoPath;
        const projectPath = `${workspacePrefix}${insideRepo}`;
        if (projectPath.length > 0)
            files.set(projectPath, mode);
    };
    const parsed = parseCommitArgs(invocation.args);
    let pathspecFileValues = [];
    let unreadablePathspec = parsed.unreadablePathspec;
    if (parsed.pathspecFromFile !== undefined) {
        if (parsed.pathspecFromFile === '-')
            unreadablePathspec = true;
        else {
            const filePath = isAbsolute(parsed.pathspecFromFile) ? parsed.pathspecFromFile : resolve(cwd, parsed.pathspecFromFile);
            try {
                const raw = readFileSync(filePath, 'utf8');
                pathspecFileValues = parsed.pathspecNul
                    ? raw.split('\0').filter((entry) => entry.length > 0)
                    : raw.split(/\r?\n/u).map((entry) => entry.replace(/\r$/u, '')).filter((entry) => entry.length > 0);
            }
            catch {
                unreadablePathspec = true;
            }
        }
    }
    if (unreadablePathspec) {
        const cached = diffNames(topLevel, ['--cached']);
        if (cached !== undefined)
            for (const repoPath of cached)
                add(repoPath, 'index');
        const changed = changedSinceHead(topLevel);
        if (changed !== undefined)
            for (const repoPath of changed)
                add(repoPath, 'worktree');
        return { topLevel, files, repoPrefix, workspacePrefix };
    }
    const cwdRelative = relativeWithin(topLevel, canonicalPath(cwd)) ?? '';
    const combinedPathspecs = [...parsed.pathspecs, ...pathspecFileValues];
    if (parsed.pathspecFromFile !== undefined && combinedPathspecs.length === 0) {
        return { topLevel, files, repoPrefix, workspacePrefix };
    }
    const pathspecs = combinedPathspecs.map((pathspec) => {
        if (cwdRelative.length === 0 || pathspec.length === 0)
            return pathspec;
        if (pathspec.startsWith('/') || pathspec.startsWith(':') || pathspec.startsWith('!') || pathspec.startsWith('^'))
            return pathspec;
        return `${cwdRelative}/${pathspec}`;
    });
    if (parsed.all) {
        // -a commits every tracked change from the worktree, including staged-only edits.
        const diff = changedSinceHead(topLevel);
        if (diff !== undefined)
            for (const repoPath of diff)
                add(repoPath, 'worktree');
        return { topLevel, files, repoPrefix, workspacePrefix };
    }
    if (pathspecs.length > 0) {
        if (parsed.include) {
            const cached = diffNames(topLevel, ['--cached']);
            if (cached === undefined)
                return undefined;
            for (const repoPath of cached)
                add(repoPath, 'index');
        }
        // Plain and --only pathspec commits take the worktree content of only the
        // named paths; --include adds those paths to the staged index selection.
        const selected = changedSinceHead(topLevel, pathspecs);
        if (selected === undefined)
            return undefined;
        for (const repoPath of selected)
            add(repoPath, 'worktree');
        return { topLevel, files, repoPrefix, workspacePrefix };
    }
    const cached = diffNames(topLevel, ['--cached']);
    if (cached === undefined)
        return undefined;
    for (const repoPath of cached)
        add(repoPath, 'index');
    return { topLevel, files, repoPrefix, workspacePrefix };
}
/**
 * Read every selected file with one index listing, one size check, and one
 * `git cat-file --batch` stream instead of spawning `git show` per file.
 */
function loadSelectedContents(workspace, selection) {
    const contents = new Map();
    const skippedLarge = new Set();
    const skippedBinary = new Set();
    const entries = [...selection.files.entries()];
    for (const [relativePath, mode] of entries) {
        if (mode !== 'worktree')
            continue;
        let buffer;
        try {
            buffer = readFileSync(join(workspace.root, relativePath));
        }
        catch {
            continue;
        }
        if (buffer.length > MAX_COMMIT_SCAN_BYTES)
            skippedLarge.add(relativePath);
        else if (buffer.includes(0))
            skippedBinary.add(relativePath);
        else
            contents.set(relativePath, buffer.toString('utf8'));
    }
    const indexEntries = entries.filter(([, mode]) => mode === 'index');
    if (indexEntries.length === 0)
        return { contents, skippedLarge, skippedBinary };
    const selectedRepoPaths = new Map();
    for (const [relativePath] of indexEntries) {
        const repoPath = selection.workspacePrefix.length > 0
            ? relativePath.startsWith(selection.workspacePrefix)
                ? relativePath.slice(selection.workspacePrefix.length)
                : relativePath
            : `${selection.repoPrefix}${relativePath}`;
        selectedRepoPaths.set(repoPath, relativePath);
    }
    const stage = runGit(selection.topLevel, ['ls-files', '--stage', '-z']);
    if (!stage.ok) {
        // Extremely old or unusual Git: keep the per-file fallback functional.
        for (const [repoPath, relativePath] of selectedRepoPaths) {
            const shown = runGit(selection.topLevel, ['show', `:${repoPath}`]);
            if (shown.ok)
                contents.set(relativePath, shown.stdout);
        }
        return { contents, skippedLarge, skippedBinary };
    }
    const oidByRepoPath = new Map();
    for (const record of stage.stdout.split('\0')) {
        const tab = record.indexOf('\t');
        if (tab < 0)
            continue;
        const meta = record.slice(0, tab).split(' ');
        if (meta[2] !== '0')
            continue;
        oidByRepoPath.set(record.slice(tab + 1), meta[1] ?? '');
    }
    const oidToRelatives = new Map();
    for (const [repoPath, relativePath] of selectedRepoPaths) {
        const oid = oidByRepoPath.get(repoPath);
        if (oid === undefined || oid.length === 0)
            continue;
        const relatives = oidToRelatives.get(oid) ?? [];
        relatives.push(relativePath);
        oidToRelatives.set(oid, relatives);
    }
    if (oidToRelatives.size === 0)
        return { contents, skippedLarge, skippedBinary };
    const oids = [...oidToRelatives.keys()];
    const checked = runGitBuffer(selection.topLevel, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], Buffer.from(`${oids.join('\n')}\n`, 'utf8'));
    if (!checked.ok) {
        for (const oid of oids) {
            const shown = runGit(selection.topLevel, ['show', oid]);
            if (!shown.ok)
                continue;
            for (const relativePath of oidToRelatives.get(oid) ?? [])
                contents.set(relativePath, shown.stdout);
        }
        return { contents, skippedLarge, skippedBinary };
    }
    const sizes = new Map();
    for (const line of checked.stdout.toString('utf8').split('\n')) {
        const parts = line.trim().split(' ');
        if (parts.length !== 3 || parts[1] !== 'blob')
            continue;
        const size = Number(parts[2]);
        if (Number.isFinite(size))
            sizes.set(parts[0] ?? '', size);
    }
    const wanted = [];
    for (const [oid, relatives] of oidToRelatives) {
        const size = sizes.get(oid);
        if (size === undefined)
            continue;
        if (size > MAX_COMMIT_SCAN_BYTES) {
            for (const relativePath of relatives)
                skippedLarge.add(relativePath);
        }
        else
            wanted.push(oid);
    }
    if (wanted.length === 0)
        return { contents, skippedLarge, skippedBinary };
    const batch = runGitBuffer(selection.topLevel, ['cat-file', '--batch'], Buffer.from(`${wanted.join('\n')}\n`, 'utf8'));
    if (!batch.ok) {
        for (const oid of wanted) {
            const shown = runGit(selection.topLevel, ['show', oid]);
            if (!shown.ok)
                continue;
            for (const relativePath of oidToRelatives.get(oid) ?? [])
                contents.set(relativePath, shown.stdout);
        }
        return { contents, skippedLarge, skippedBinary };
    }
    const output = batch.stdout;
    let offset = 0;
    for (const oid of wanted) {
        const newline = output.indexOf(0x0a, offset);
        if (newline < 0)
            break;
        const header = output.subarray(offset, newline).toString('utf8').split(' ');
        if (header[1] !== 'blob') {
            offset = newline + 1;
            continue;
        }
        const size = Number(header[2]);
        const start = newline + 1;
        const end = start + size;
        if (!Number.isFinite(size) || end > output.length)
            break;
        const relatives = oidToRelatives.get(oid) ?? [];
        const content = output.subarray(start, end);
        if (content.includes(0)) {
            for (const relativePath of relatives)
                skippedBinary.add(relativePath);
        }
        else {
            for (const relativePath of relatives)
                contents.set(relativePath, content.toString('utf8'));
        }
        offset = end + 1;
    }
    return { contents, skippedLarge, skippedBinary };
}
/** Inspect git commit invocations in a pending shell call. */
export function analyzeCommitCommand(workspace, command, flavor, workdir) {
    let blocking;
    const warnings = [];
    try {
        const invocations = findGitCommandInvocations(command, flavor, {
            workspaceRoot: workspace.realRoot,
            ...(workdir === undefined ? {} : { workdir }),
        }).filter((invocation) => invocation.subcommand === 'commit');
        if (invocations.length === 0)
            return { warnings: [] };
        let config;
        try {
            config = cachedStudioConfig(workspace.root);
        }
        catch {
            return { warnings: [] };
        }
        const rows = readEngineTable(join(workspace.root, '.dsh/engines/engines.tsv'));
        for (const invocation of invocations) {
            const selection = selectCommitFiles(workspace, invocation);
            if (selection === undefined)
                continue;
            const entries = [...selection.files.entries()];
            const { contents, skippedLarge, skippedBinary } = loadSelectedContents(workspace, selection);
            const skipDetail = (relativePath) => {
                if (skippedLarge.has(relativePath))
                    return `larger than ${MAX_COMMIT_SCAN_BYTES / (1024 * 1024)} MiB`;
                if (skippedBinary.has(relativePath))
                    return 'binary';
                return undefined;
            };
            // Blocking JSON validity runs first, before any advisory work.
            const badJson = [];
            const lfsUnread = [];
            for (const [relativePath] of entries) {
                if (!DATA_JSON.test(relativePath))
                    continue;
                let content = contents.get(relativePath);
                if (content === undefined) {
                    const detail = skipDetail(relativePath);
                    if (detail !== undefined)
                        warnings.push(`SKIPPED: ${relativePath} is ${detail}, so the JSON check did NOT read it.`);
                    continue;
                }
                if (content.startsWith('version https://git-lfs.github.com/spec/')) {
                    try {
                        content = readFileSync(join(workspace.root, relativePath), 'utf8');
                    }
                    catch {
                        lfsUnread.push(relativePath);
                        continue;
                    }
                }
                try {
                    JSON.parse(content.replace(/^\uFEFF/u, ''));
                }
                catch {
                    badJson.push(relativePath);
                }
            }
            if (badJson.length > 0) {
                blocking = badJson.map((path) => `BLOCKED: ${path} is not valid JSON`).join('\n');
                return { blocking, warnings };
            }
            if (lfsUnread.length > 0)
                warnings.push(`SKIPPED: ${lfsUnread.length} staged data file(s) are Git LFS pointers with no working copy, so the JSON check did NOT read them: ${lfsUnread.join(' ')}`);
            // Design documents required by the resolved workflow tier.
            const workflow = resolveSetting(config, 'modes.workflow').value || 'minimal';
            const required = workflow === 'full'
                ? ['Overview', 'Player Fantasy', 'Detailed', 'Formulas', 'Edge Cases', 'Dependencies', 'Tuning Knobs', 'Acceptance Criteria']
                : workflow === 'standard'
                    ? ['Overview', 'Detailed', 'Edge Cases', 'Dependencies', 'Acceptance Criteria']
                    : [];
            for (const [relativePath] of entries) {
                if (!/^design\/gdd\/[^/]+\.md$/u.test(relativePath) || EXCLUDED_GDD.test(`/${relativePath}`))
                    continue;
                const content = contents.get(relativePath);
                if (content === undefined) {
                    const detail = skipDetail(relativePath);
                    if (detail !== undefined)
                        warnings.push(`SKIPPED: ${relativePath} is ${detail}, so design section checks did NOT read it.`);
                    continue;
                }
                const lower = content.toLowerCase();
                for (const section of required) {
                    if (!lower.includes(section.toLowerCase()))
                        warnings.push(`DESIGN: ${relativePath} missing section required at workflow=${workflow}: ${section}`);
                }
            }
            // Code-root dependent scans.
            const codeRoot = resolveCodeRoot(config, rows);
            if (codeRoot.status !== 'ok' || codeRoot.root === undefined) {
                if (entries.some(([path]) => SOURCE_EXT.test(path))) {
                    if (codeRoot.status === 'invalid') {
                        warnings.push(`SKIPPED: source files are staged but the code root is invalid (${codeRoot.reason ?? 'invalid'}). The hardcoded-value and TODO-owner scans did NOT run. Fix engine.code_root in project.yaml, or remove it to use the engine's folder.`);
                    }
                    else {
                        warnings.push('SKIPPED: source files are staged but no code root could be resolved (engine.name unset, and the tree does not name one unambiguously). The hardcoded-value and TODO-owner scans did NOT run. Run /setup-engine, or set engine.name in project.yaml.');
                    }
                }
                continue;
            }
            for (const [relativePath] of entries) {
                if (!inCodeRoot(relativePath, codeRoot.root))
                    continue;
                const content = contents.get(relativePath);
                if (content === undefined) {
                    const detail = skipDetail(relativePath);
                    if (detail !== undefined && (CODE_EXT.test(relativePath) || relativePath.endsWith('.gdshader') || relativePath.endsWith('.shader'))) {
                        warnings.push(`SKIPPED: ${relativePath} is ${detail}, so source scans did NOT read it.`);
                    }
                    continue;
                }
                if (CODE_EXT.test(relativePath) && /(?:damage|health|speed|rate|chance|cost|duration)[ \t]*[:=][ \t]*[0-9]+/u.test(content)) {
                    warnings.push(`CODE: ${relativePath} may contain hardcoded gameplay values. Use data files.`);
                }
                if (/(?:TODO|FIXME|HACK)[^(]/u.test(content)) {
                    warnings.push(`STYLE: ${relativePath} has TODO/FIXME without owner tag. Use TODO(name) format.`);
                }
            }
        }
        return { ...(blocking === undefined ? {} : { blocking }), warnings: [...new Set(warnings)] };
    }
    catch {
        return { warnings: [] };
    }
}
/** Format commit warnings for the model-visible tool result. */
export function formatCommitWarnings(warnings) {
    if (warnings.length === 0)
        return '';
    return ['=== Commit Validation Warnings ===', ...warnings.map((warning) => `- ${warning}`), '================================'].join('\n');
}
/** True when git is available in this environment. */
export function hasGit() {
    return existsSync(process.env.GIT_EXEC_PATH ?? '/usr/bin/git') || spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
}
//# sourceMappingURL=commit-guard.js.map