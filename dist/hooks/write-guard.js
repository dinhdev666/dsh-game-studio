/**
 * Native write advisories.
 *
 * These checks observe a file mutation after it succeeded and attach a
 * model-visible warning without rolling back the write. The snapshot taken
 * before dispatch lets them report what changed without blocking the tool.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, posix, resolve } from 'node:path';
import { resolveCodeRoot } from '../config/engine.js';
import { LOCALLY_OVERRIDABLE, STUDIO_ENUMS } from '../config/studio-config.js';
import { cachedStudioConfig } from './config-cache.js';
import { intendedMutationPaths } from './targets.js';
import { asRecord, relativeToWorkspace } from './workspace.js';
const COMMENTABLE_EXTENSIONS = new Set(['gd', 'py', 'cs', 'cpp', 'cc', 'cxx', 'h', 'hpp', 'js', 'mjs', 'ts', 'tsx', 'lua', 'html', 'htm', 'md', 'gdshader', 'shader', 'hlsl', 'glsl', 'sh']);
const SOURCE_EXTENSIONS = new Set(['gd', 'py', 'cs', 'cpp', 'cc', 'cxx', 'h', 'hpp', 'js', 'mjs', 'ts', 'tsx', 'lua', 'java', 'kt', 'rs']);
const ROOT_FRAMEWORK_FOLDERS = new Set(['.dsh', '.git', 'production', 'design', 'docs', 'tests', 'tools', 'prototypes', 'studio-tests', 'node_modules', 'dist']);
const CONTENT_SNAPSHOT_FILES = new Set(['project.yaml', 'project.local.yaml', 'design/registry/entities.yaml', 'docs/architecture/tr-registry.yaml']);
function readOptional(path) {
    try {
        return readFileSync(path, 'utf8');
    }
    catch {
        return undefined;
    }
}
/** Capture pre-dispatch state for every file target a mutation tool names. */
export function snapshotMutationTargets(workspace, exec) {
    const snapshots = [];
    const seen = new Set();
    for (const raw of intendedMutationPaths(exec)) {
        const absolute = resolve(workspace.root, raw);
        const relative = relativeToWorkspace(workspace, absolute);
        if (relative === undefined || relative.length === 0 || seen.has(relative))
            continue;
        seen.add(relative);
        let existed = false;
        try {
            existed = statSync(absolute).isFile();
        }
        catch {
            existed = false;
        }
        // Only YAML config and registries need the previous text; other mutations
        // keep metadata only so large assets are never read twice.
        const content = existed && CONTENT_SNAPSHOT_FILES.has(relative) ? readOptional(absolute) : undefined;
        snapshots.push({ absolute, relative, existed, ...(content === undefined ? {} : { content }) });
    }
    return snapshots;
}
/** True when the calling agent's durable header identifies delegated work. */
export function isSubagentCaller(agent) {
    if (agent === undefined)
        return false;
    const record = asRecord(agent);
    const header = asRecord(record?.session)?.header;
    const headerRecord = asRecord(header);
    if (headerRecord === undefined)
        return false;
    const origin = headerRecord.origin;
    if (origin === 'subagent' || origin === 'delegated')
        return true;
    if (typeof headerRecord.delegationDepth === 'number' && headerRecord.delegationDepth > 0)
        return true;
    return headerRecord.parentSession !== undefined && headerRecord.parentSession !== null;
}
function opensBlockScalar(text, indent) {
    let rest = text;
    let level = indent;
    if (rest === '-' || rest.startsWith('- ')) {
        rest = rest.slice(1).replace(/^ +/u, '');
        if (/^[|>][-+0-9]*[ \t]*(?:#.*)?$/u.test(rest))
            return indent;
        level += text.length - rest.length;
    }
    if (rest.length === 0 || /^[:# \t]/u.test(rest))
        return -1;
    const colon = rest.indexOf(':');
    if (colon < 0)
        return -1;
    const value = rest.slice(colon + 1).replace(/^[ \t]+/u, '').replace(/[ \t]+$/u, '');
    return /^[|>][-+0-9]*[ \t]*(?:#.*)?$/u.test(value) ? level : -1;
}
/** Scalar leaves of the studio YAML subset, with line numbers, mirroring yaml-helper.sh. */
export function yamlLeaves(text) {
    const leaves = [];
    const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
    const stack = [];
    let blockIndent = -1;
    for (let index = 0; index < lines.length; index += 1) {
        let line = (lines[index] ?? '').replace(/\r$/u, '');
        let indent = 0;
        while (line[indent] === ' ')
            indent += 1;
        const body = line.slice(indent);
        const first = body[0];
        const trimmed = body.replace(/^[ \t]+/u, '');
        if (trimmed.length === 0 || trimmed.startsWith('#'))
            continue;
        if (blockIndent >= 0) {
            if (indent > blockIndent)
                continue;
            blockIndent = -1;
        }
        blockIndent = opensBlockScalar(body, indent);
        if (first === '-' || first === '\t')
            continue;
        const colon = body.indexOf(':');
        if (colon <= 0)
            continue;
        const key = body.slice(0, colon);
        let value = body.slice(colon + 1).replace(/^[ \t]+/u, '');
        while (stack.length > 0 && (stack[stack.length - 1]?.indent ?? 0) >= indent)
            stack.pop();
        const prefix = stack.map((entry) => entry.key).join('.');
        const path = prefix.length === 0 ? key : `${prefix}.${key}`;
        if (value.length === 0 || value.startsWith('#')) {
            stack.push({ indent, key });
            continue;
        }
        const quote = value[0];
        if (quote === '"' || quote === "'") {
            value = value.slice(1);
            const end = value.indexOf(quote);
            if (end >= 0)
                value = value.slice(0, end);
        }
        else {
            const comment = value.indexOf(' #');
            if (comment >= 0)
                value = value.slice(0, comment);
            value = value.replace(/[ \t]+$/u, '');
        }
        leaves.push({ path, value, line: index + 1 });
    }
    return leaves;
}
function configWarnings(snapshot, current) {
    const relative = snapshot.relative;
    if (relative === 'production/review-mode.txt') {
        const first = current.split(/\r?\n/u).map((line) => line.trim()).find((line) => line.length > 0);
        return [`It sets the review mode (${first ?? '-'}) in production/review-mode.txt. That pins it past what modes.rigor would choose; fine if you set it through /project-settings.`];
    }
    if (relative !== 'project.yaml' && relative !== 'project.local.yaml')
        return [];
    const oldLeaves = snapshot.content === undefined ? [] : yamlLeaves(snapshot.content);
    const oldByPath = new Map(oldLeaves.map((leaf) => [leaf.path, leaf.value]));
    const warnings = [];
    for (const leaf of yamlLeaves(current)) {
        const changed = !oldByPath.has(leaf.path) || oldByPath.get(leaf.path) !== leaf.value;
        const allowed = STUDIO_ENUMS[leaf.path] ?? (leaf.path === 'testing.strict' ? ['true', 'false'] : undefined);
        const lower = leaf.value.trim().toLowerCase();
        const valid = allowed !== undefined && (leaf.path === 'engine.name'
            ? allowed.some((entry) => lower === entry.toLowerCase() || (entry === 'Unreal' && lower.startsWith('unreal')))
            : allowed.includes(leaf.value));
        if (allowed !== undefined && changed && !valid) {
            warnings.push(`${relative} line ${leaf.line}: ${leaf.path} is ${leaf.value}, not one of ${allowed.join('|')}.`);
        }
        if (relative === 'project.local.yaml' && !LOCALLY_OVERRIDABLE.has(leaf.path) && leaf.path !== 'schema_version' && !leaf.path.startsWith('framework.') && !oldByPath.has(leaf.path)) {
            warnings.push(`${relative} line ${leaf.line}: ${leaf.path} cannot be set locally, so resolution ignores it; it belongs in project.yaml.`);
        }
        if (leaf.path === 'modes.review_mode' && changed) {
            warnings.push(`It sets the review mode (${leaf.value}) in ${relative}. That pins it past what modes.rigor would choose; fine if you set it through /project-settings.`);
        }
    }
    return warnings;
}
function extensionOf(relative) {
    const name = basename(relative);
    const dot = name.lastIndexOf('.');
    return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}
function prototypeWarnings(config, snapshot, current) {
    const relative = snapshot.relative;
    const codeRoot = resolveCodeRoot(config);
    const roots = [];
    if (codeRoot.status === 'ok' && codeRoot.root !== undefined) {
        if (codeRoot.root !== '.')
            roots.push(codeRoot.root.replace(/\/$/u, ''));
    }
    else if (codeRoot.status === 'unset') {
        roots.push('src', 'Assets', 'Source');
    }
    const inPrototypes = relative.startsWith('prototypes/');
    const rootMatch = roots.find((root) => relative === root || relative.startsWith(`${root}/`));
    if (!inPrototypes && rootMatch === undefined && codeRoot.root !== '.')
        return [];
    if (codeRoot.root === '.' && !inPrototypes) {
        const top = relative.split('/')[0] ?? '';
        if (['.dsh', '.git', 'production', 'design', 'docs', 'tests', 'tools', 'prototypes', 'studio-tests', 'node_modules', 'dist'].includes(top))
            return [];
    }
    const warnings = [];
    if (inPrototypes) {
        const extension = extensionOf(relative);
        if (COMMENTABLE_EXTENSIONS.has(extension)) {
            const firstLines = current.split(/\r?\n/u).slice(0, 5).join('\n');
            if (!firstLines.includes('PROTOTYPE - NOT FOR PRODUCTION') && !firstLines.includes('VERTICAL SLICE - NOT FOR PRODUCTION')) {
                const expected = /^prototypes\/[^/]*-vertical-slice\//u.test(relative) ? 'VERTICAL SLICE - NOT FOR PRODUCTION' : 'PROTOTYPE - NOT FOR PRODUCTION';
                warnings.push(`${relative} lacks its ${expected} header in its first lines.`);
            }
        }
    }
    if (roots.length === 0 && codeRoot.root !== '.')
        return warnings;
    const lines = current.split(/\r?\n/u);
    if (codeRoot.root === '.' && inPrototypes) {
        for (let index = 0; index < lines.length; index += 1) {
            const line = (lines[index] ?? '').replace(/\r$/u, '');
            const specifiers = line.matchAll(/(?:res:\/\/|\.\.\/)[^\s"'`()]+/gu);
            for (const match of specifiers) {
                const specifier = match[0];
                const target = specifier.startsWith('res://')
                    ? posix.normalize(specifier.slice('res://'.length))
                    : posix.normalize(posix.join(posix.dirname(relative), specifier));
                if (target.startsWith('../') || target.startsWith('prototypes/') || target === '..')
                    continue;
                const top = target.split('/')[0] ?? '';
                if (ROOT_FRAMEWORK_FOLDERS.has(top))
                    continue;
                warnings.push(`${relative} line ${index + 1} reaches from prototypes/ into the code root: ${line.trim()}`);
                break;
            }
        }
        return warnings;
    }
    const alternative = roots.join('|');
    for (let index = 0; index < lines.length; index += 1) {
        const line = (lines[index] ?? '').replace(/\r$/u, '');
        const pattern = inPrototypes
            ? (alternative.length > 0 ? new RegExp(`(?:res://|\\.\\./)(?:\\.\\./)*(?:${alternative})/`, 'u') : undefined)
            : /(?:res:\/\/|\.\.\/|["'(<])(?:\.\.\/)*prototypes\//u;
        if (pattern?.test(line) === true) {
            warnings.push(inPrototypes
                ? `${relative} line ${index + 1} reaches from prototypes/ into the code root: ${line.trim()}`
                : `${relative} line ${index + 1} reaches from the code root into prototypes/: ${line.trim()}`);
        }
    }
    return warnings;
}
function freezeWarnings(workspace, relative) {
    if (!relative.startsWith('assets/data/strings/'))
        return [];
    const freezeFile = 'production/localization/freeze-status.md';
    const text = readOptional(resolve(workspace.root, freezeFile));
    if (text === undefined)
        return [];
    let active = false;
    let called = '';
    for (const line of text.split(/\r?\n/u)) {
        const upper = line.toUpperCase();
        if (/^\*\*STATUS\*\*:[ \t]*ACTIVE(?:[ \t]|$)/u.test(upper) || /^STATUS:[ \t]*ACTIVE(?:[ \t]|$)/u.test(upper))
            active = true;
        const calledMatch = /^\*\*CALLED\*\*:[ \t]*(.*)$/iu.exec(line);
        if (calledMatch !== null)
            called = (calledMatch[1] ?? '').trim();
    }
    if (!active)
        return [];
    return [`The string freeze is ACTIVE (${freezeFile}, called ${called.length > 0 ? called : '-'}): record this change under Post-Freeze Changes there, or lift the freeze first.`];
}
function agentWarnings(relative, snapshot, agent) {
    if (!isSubagentCaller(agent))
        return [];
    if (relative.startsWith('.dsh/agent-memory/') || relative === 'production/session-state/active.md')
        return [];
    if (!(relative.startsWith('production/') || relative.startsWith('docs/') || relative.startsWith('tests/'))) {
        return [`A subagent writes ${relative}, outside production/, docs/ and tests/: the subagent exception covers only a new file at the path its skill named.`];
    }
    if (snapshot.existed)
        return [`A subagent writes ${relative}, which already exists: the subagent exception covers only a new file at the path its skill named.`];
    return [];
}
function overwriteWarning(snapshot, toolName) {
    if (toolName !== 'write' || !snapshot.existed)
        return [];
    const relative = snapshot.relative;
    let why;
    if (/^production\/epics\/[^/]+\/EPIC\.md$/u.test(relative))
        why = '/create-epics updates an existing EPIC.md in place and never rewrites it';
    else if (relative === 'project.godot')
        why = '/setup-engine never replaces an existing Godot project file';
    else if (relative.startsWith('tests/helpers/'))
        why = '/test-helpers never overwrites existing helpers, which may hold hand-written code';
    else if (relative === 'docs/tech-debt-register.md')
        why = '/tech-debt appends to the register and never rewrites it';
    else if (relative.startsWith('docs/engine-reference/'))
        why = '/setup-engine never overwrites an engine reference doc without asking';
    return why === undefined ? [] : [`It replaces ${relative}, which is never overwritten: ${why}. Edit it in place, or ask first.`];
}
/** Collect every native write-guard advisory for one successful file mutation. */
export function writeGuardAdvisories(workspace, exec, snapshots) {
    if (snapshots.length === 0)
        return [];
    let config;
    try {
        config = cachedStudioConfig(workspace.root);
    }
    catch {
        return [];
    }
    const toolName = exec.name.toLowerCase();
    const warnings = [];
    for (const snapshot of snapshots) {
        const current = existsSync(snapshot.absolute) ? readOptional(snapshot.absolute) : undefined;
        if (current === undefined)
            continue;
        warnings.push(...overwriteWarning(snapshot, toolName));
        warnings.push(...configWarnings(snapshot, current));
        warnings.push(...prototypeWarnings(config, snapshot, current));
        warnings.push(...freezeWarnings(workspace, snapshot.relative));
        warnings.push(...agentWarnings(snapshot.relative, snapshot, exec.agent));
    }
    return [...new Set(warnings)];
}
/** Format the write-guard advisory for the model-visible tool result. */
export function formatWriteAdvisory(relativePaths, warnings) {
    if (warnings.length === 0)
        return '';
    const max = 6;
    const shown = warnings.slice(0, max).map((warning) => `- ${warning}`);
    if (warnings.length > max)
        shown.push(`- and ${warnings.length - max} more.`);
    const path = relativePaths.length === 1 ? relativePaths[0] : relativePaths.join(', ');
    return [
        `=== Write check on ${path ?? 'changed file'} (a warning; the write went ahead) ===`,
        ...shown,
        'Fix any real problem before continuing, or ask the user before changing a protected file.',
    ].join('\n');
}
/** Format an asset validation finding, or an empty string when the file is clean. */
export function checkAssetPath(workspace, relative) {
    const warnings = [];
    const errors = [];
    if (!(relative.startsWith('assets/') || relative.startsWith('Assets/') || relative.startsWith('Content/')))
        return { warnings, errors };
    if (relative.startsWith('assets/')) {
        const filename = basename(relative);
        if (/[A-Z\s-]/u.test(filename))
            warnings.push(`NAMING: ${relative} must be lowercase with underscores (got: ${filename})`);
    }
    if (/^(?:assets|Assets|Content)\/(?:.*\/)?[Dd]ata\/.*\.[Jj][Ss][Oo][Nn]$/u.test(relative)) {
        let text;
        try {
            text = readFileSync(resolve(workspace.root, relative), 'utf8');
        }
        catch {
            warnings.push(`UNCHECKED: cannot validate JSON (file unreadable) — ${relative}`);
        }
        if (text !== undefined) {
            try {
                JSON.parse(text.replace(/^\uFEFF/u, ''));
            }
            catch (error) {
                errors.push(`FORMAT: ${relative} is not valid JSON — fix syntax errors before continuing (${error instanceof Error ? error.message : String(error)})`);
            }
        }
    }
    return { warnings, errors };
}
/** Format asset validation output appended to the tool result. */
export function formatAssetAdvisory(warnings, errors) {
    if (warnings.length === 0 && errors.length === 0)
        return '';
    const lines = [];
    if (errors.length > 0) {
        lines.push('=== Asset Validation: ERRORS ===', ...errors.map((error) => `  ${error}`), '================================', 'The file was written but is broken. Fix it now, before continuing.');
    }
    if (warnings.length > 0) {
        lines.push('=== Asset Validation: Warnings ===', ...warnings.map((warning) => `  ${warning}`), '==================================', '(Warnings are advisory. Fix before final commit.)');
    }
    return lines.join('\n');
}
/** Native skill-change advisory, matching upstream's static-test reminder. */
export function skillChangeAdvisory(relative) {
    const match = /^\.dsh\/skills\/([^/]+)(?:\/|$)/u.exec(relative.replace(/\\/gu, '/'));
    if (match?.[1] === undefined)
        return '';
    return `Skill modified: ${match[1]}. Run /skill-test static ${match[1]} to validate structural compliance.`;
}
export function sourceExtension(relative) {
    return SOURCE_EXTENSIONS.has(extensionOf(relative));
}
//# sourceMappingURL=write-guard.js.map