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
import { join, relative } from 'node:path';
import { readEngineTable, resolveCodeRoot } from '../config/engine.js';
import { loadStudioConfig, resolveSetting } from '../config/studio-config.js';
import { findGitCommandInvocations } from './shell.js';
import { canonicalPath } from './workspace.js';
const DATA_JSON = /^(?:assets|Assets|Content)\/(?:.*\/)?[Dd]ata\/.*\.[Jj][Ss][Oo][Nn]$/u;
const SOURCE_EXT = /\.(?:gd|cs|cpp|cc|hpp|h|c|py|js|ts|rs|java|kt|lua|gdshader|shader|hlsl)$/iu;
const CODE_EXT = /\.(?:gd|cs|cpp|cc|hpp|h|c|py|js|ts|rs|java|kt|lua)$/iu;
const EXCLUDED_GDD = /\/(?:game-concept|systems-index|game-pillars|gdd-cross-review-[^/]*|gameplay-tags|fixture-swap-ledger|entity-registry|sound-bible)\.md$/u;
const CODE_ROOT_SKIP = new Set(['.dsh', '.claude', '.git', 'production', 'design', 'docs', 'tests', 'tools', 'studio-tests', 'prototypes', 'node_modules', 'dist', '.godot', '.venv', 'venv', '__pycache__']);
function runGit(cwd, args) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 8000 });
    if (result.error !== undefined || result.status !== 0)
        return { ok: false, stdout: '' };
    return { ok: true, stdout: result.stdout };
}
function nulList(stdout) {
    return stdout.split('\0').map((item) => item.replace(/\r$/u, '')).filter((item) => item.length > 0);
}
function parseCommitArgs(args) {
    let all = false;
    let include = false;
    const pathspecs = [];
    let afterDoubleDash = false;
    const withValue = new Set(['-m', '--message', '-F', '--file', '-C', '--reuse-message', '-c', '--reedit-message', '-t', '--template', '--author', '--date', '--cleanup', '--fixup', '--squash', '--trailer', '--pathspec-from-file']);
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
            if (flags.includes('a'))
                all = true;
            if (flags.includes('i'))
                include = true;
            if (flags.includes('m') || flags.includes('F') || flags.includes('C') || flags.includes('c') || flags.includes('t'))
                index += 1;
            continue;
        }
        pathspecs.push(value);
    }
    return { all, include, pathspecs };
}
function inCodeRoot(relativePath, codeRoot) {
    if (codeRoot === '.') {
        const top = relativePath.split('/')[0] ?? '';
        return !CODE_ROOT_SKIP.has(top);
    }
    const normalized = codeRoot.replace(/\/$/u, '');
    return relativePath === normalized || relativePath.startsWith(`${normalized}/`);
}
function selectCommitFiles(workspace, invocation) {
    const cwd = invocation.cwd ?? workspace.root;
    const top = runGit(cwd, ['rev-parse', '--show-toplevel']);
    if (!top.ok)
        return undefined;
    const topLevel = canonicalPath(top.stdout.trim());
    const project = canonicalPath(workspace.root);
    const rel = relative(topLevel, project).split('\\').join('/');
    if (rel.startsWith('..'))
        return undefined;
    const prefix = rel.length === 0 ? '' : `${rel}/`;
    const cached = runGit(topLevel, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']);
    if (!cached.ok)
        return undefined;
    const files = new Map();
    const add = (repoPath, mode) => {
        if (!repoPath.startsWith(prefix))
            return;
        const projectPath = repoPath.slice(prefix.length);
        if (projectPath.length > 0)
            files.set(projectPath, mode);
    };
    for (const repoPath of nulList(cached.stdout))
        add(repoPath, 'index');
    const parsed = parseCommitArgs(invocation.args);
    const usesWorktree = parsed.all || parsed.include || parsed.pathspecs.length > 0;
    if (usesWorktree) {
        const diff = runGit(topLevel, ['diff', '--name-only', '--diff-filter=ACMR', '-z']);
        if (diff.ok)
            for (const repoPath of nulList(diff.stdout))
                add(repoPath, 'worktree');
    }
    return { topLevel, files };
}
function readCommitted(workspace, selection, relativePath, mode) {
    if (mode === 'worktree') {
        try {
            return readFileSync(join(workspace.root, relativePath), 'utf8');
        }
        catch {
            return undefined;
        }
    }
    const rel = relative(selection.topLevel, canonicalPath(workspace.root)).split('\\').join('/');
    const repoPath = rel.length === 0 ? relativePath : `${rel}/${relativePath}`;
    const shown = runGit(selection.topLevel, ['show', `:${repoPath}`]);
    return shown.ok ? shown.stdout : undefined;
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
            config = loadStudioConfig(workspace.root);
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
            // Blocking JSON validity runs first, before any advisory work.
            const badJson = [];
            const lfsUnread = [];
            for (const [relativePath, mode] of entries) {
                if (!DATA_JSON.test(relativePath))
                    continue;
                let content = readCommitted(workspace, selection, relativePath, mode);
                if (content === undefined)
                    continue;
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
            for (const [relativePath, mode] of entries) {
                if (!/^design\/gdd\/[^/]+\.md$/u.test(relativePath) || EXCLUDED_GDD.test(`/${relativePath}`))
                    continue;
                const content = readCommitted(workspace, selection, relativePath, mode);
                if (content === undefined)
                    continue;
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
            for (const [relativePath, mode] of entries) {
                if (!inCodeRoot(relativePath, codeRoot.root))
                    continue;
                const content = readCommitted(workspace, selection, relativePath, mode);
                if (content === undefined)
                    continue;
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