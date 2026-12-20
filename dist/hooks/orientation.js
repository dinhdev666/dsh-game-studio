/**
 * Session orientation and gap observations for initialized workspaces.
 *
 * This is the native DSH counterpart of the upstream session-start and
 * detect-gaps hooks. It only reads files and git metadata; it never mutates a
 * project or advances a stage.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readEngineTable, resolveCodeRoot } from '../config/engine.js';
import { resolveSetting } from '../config/studio-config.js';
import { scalarAt } from '../config/yaml.js';
import { cachedStudioConfig, preferenceSources } from './config-cache.js';
const SOURCE_EXTENSIONS = new Set(['.gd', '.cs', '.cpp', '.c', '.h', '.hpp', '.rs', '.py', '.js', '.ts', '.lua', '.java', '.kt']);
const CODE_ROOT_SKIP = new Set(['.dsh', '.claude', '.git', 'production', 'design', 'docs', 'tests', 'tools', 'studio-tests', 'prototypes', 'node_modules', 'dist', '.godot', '.venv', 'venv', '__pycache__']);
function gitOutput(root, args) {
    try {
        const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 2000, maxBuffer: 1024 * 1024 });
        if (result.error !== undefined || result.status !== 0)
            return undefined;
        return result.stdout.replace(/\r/gu, '').trimEnd();
    }
    catch {
        return undefined;
    }
}
function readOptional(path) {
    try {
        return readFileSync(path, 'utf8');
    }
    catch {
        return undefined;
    }
}
function lines(text) {
    return text === undefined ? [] : text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
}
function walk(root, directory = root, options = {}) {
    const out = [];
    const limit = options.limit ?? 10000;
    let stack = [directory];
    while (stack.length > 0 && out.length < limit) {
        const current = stack.pop();
        let entries;
        try {
            entries = readdirSync(current, { withFileTypes: true });
        }
        catch {
            continue;
        }
        for (const entry of entries) {
            if (out.length >= limit)
                break;
            const absolute = join(current, entry.name);
            const rel = relative(root, absolute).split('\\').join('/');
            if (options.skipFramework === true && current === root && CODE_ROOT_SKIP.has(entry.name))
                continue;
            if (entry.isDirectory())
                stack.push(absolute);
            else if (entry.isFile())
                out.push({ relative: rel, absolute });
        }
    }
    return out;
}
function isSourceFile(path) {
    const dot = path.lastIndexOf('.');
    return dot > 0 && SOURCE_EXTENSIONS.has(path.slice(dot).toLowerCase());
}
function sessionStateEnabled(config) {
    for (const source of preferenceSources(config)) {
        if (source?.exists !== true)
            continue;
        const value = scalarAt(source.data, 'features.session_state');
        if (value === 'off' || value === 'false')
            return false;
        if (value === 'on' || value === 'true')
            return true;
    }
    return true;
}
function latestByMtime(directory, predicate) {
    try {
        const entries = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isFile() && predicate(entry.name));
        let best;
        for (const entry of entries) {
            try {
                const mtime = statSync(join(directory, entry.name)).mtimeMs;
                if (best === undefined || mtime > best.mtime || (mtime === best.mtime && entry.name > best.name))
                    best = { name: entry.name, mtime };
            }
            catch {
                // A file removed during listing is ignored.
            }
        }
        return best?.name;
    }
    catch {
        return undefined;
    }
}
function checkpointPreview(workspace, branch) {
    const relativePath = 'production/session-state/active.md';
    const absolute = join(workspace.root, relativePath);
    const text = readOptional(absolute);
    if (text === undefined)
        return [];
    const allLines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
    const total = allLines.length;
    const openPattern = /^\s*<!-- CHECKPOINT -->\s*$/u;
    const closePattern = /^\s*<!-- \/CHECKPOINT -->\s*$/u;
    const openIndexes = allLines.flatMap((line, index) => openPattern.test(line) ? [index] : []);
    const closeIndexes = allLines.flatMap((line, index) => closePattern.test(line) ? [index] : []);
    const out = ['Active session state detected at production/session-state/active.md. Read it to recover context before continuing.'];
    if (openIndexes.length > 0 && closeIndexes.length === 0) {
        out.push('[!] CHECKPOINT block is not terminated — no <!-- /CHECKPOINT --> marker. Not previewing it; recreate from .dsh/docs/templates/session-state.md.');
        out.push(`... (${total} total lines — read the full file to continue)`);
    }
    else if (openIndexes.length > 0 && closeIndexes.length > 0) {
        const start = openIndexes[0];
        const end = closeIndexes.find((index) => index > start);
        if (end === undefined) {
            out.push('[!] CHECKPOINT block is not terminated — no <!-- /CHECKPOINT --> marker after the opening marker. Recreate from .dsh/docs/templates/session-state.md.');
        }
        else {
            const checkpoint = allLines.slice(start + 1, end);
            const nonEmpty = checkpoint.join('\n').trim().length > 0;
            if (nonEmpty) {
                const branchLine = checkpoint.find((line) => /^\*\*Branch(?::\*\*|\*\*:)\s*/u.test(line));
                if (branchLine !== undefined) {
                    let checkpointBranch = branchLine.replace(/^\*\*Branch(?::\*\*|\*\*:)\s*/u, '').trim();
                    const quoted = /^`([^`]*)`/u.exec(checkpointBranch);
                    checkpointBranch = quoted?.[1] ?? checkpointBranch.split(/\s+/u)[0] ?? '';
                    if (checkpointBranch.length > 0 && !checkpointBranch.startsWith('[') && branch !== undefined && branch.length > 0 && branch !== 'HEAD' && checkpointBranch !== branch) {
                        out.push(`[!] This checkpoint is from branch ${checkpointBranch}; you are on ${branch}. Check it still applies before acting on it.`);
                    }
                }
                out.push('Checkpoint:');
                let chars = 0;
                let cut = false;
                for (const line of checkpoint) {
                    if (chars + line.length + 1 > 3000 || out.length > 25 + 2) {
                        cut = true;
                        break;
                    }
                    out.push(line);
                    chars += line.length + 1;
                }
                if (cut)
                    out.push('  ... checkpoint truncated — read production/session-state/active.md for the rest');
                out.push(`  ... (${total} total lines — read the full file for detail)`);
            }
        }
    }
    else {
        out.push('Quick summary (first 20 lines — no CHECKPOINT block in this file):');
        out.push(...allLines.slice(0, 20));
        out.push(`  ... (${total} total lines — read the full file to continue)`);
        out.push('NOTE: recreate from .dsh/docs/templates/session-state.md so recovery reads a bounded checkpoint instead of a slice.');
    }
    if (total > 200)
        out.push(`Note: ${total} lines. Narrative can be rotated into production/session-logs/ with bash .dsh/scripts/rotate-session-state.sh`);
    return out;
}
function engineReferenceObservation(workspace, config) {
    const engine = scalarAt(config.base.data, 'engine.name');
    const instructionText = readOptional(join(workspace.root, 'AGENTS.md'));
    if (engine === undefined || instructionText === undefined)
        return [];
    const configured = engine.toLowerCase().split(/\s+/u)[0] ?? '';
    let referenced;
    for (const line of lines(instructionText)) {
        const plain = /^Engine reference:\s*docs\/engine-reference\/([a-z]+)\/VERSION\.md/u.exec(line.trim());
        const atImport = /^@docs\/engine-reference\/([a-z]+)\/VERSION\.md/u.exec(line.trim());
        if (plain?.[1] !== undefined) {
            referenced = plain[1];
            break;
        }
        if (atImport?.[1] !== undefined)
            referenced = atImport[1];
    }
    if (referenced !== undefined && configured.length > 0 && referenced !== configured) {
        return [`[!] Engine reference mismatch: project.yaml engine.name is ${configured}, but AGENTS.md names docs/engine-reference/${referenced}/VERSION.md. Re-run /setup-engine or update the ENGINE-REFERENCE-IMPORT line.`];
    }
    if (referenced === undefined && configured.length > 0 && existsSync(join(workspace.root, 'docs/engine-reference', configured, 'VERSION.md')) && instructionText.includes('ENGINE-REFERENCE-IMPORT')) {
        return [`[!] No engine reference chosen in AGENTS.md: project.yaml engine.name is ${configured}, but no Engine reference line for docs/engine-reference/${configured}/VERSION.md appears under the marker. Re-run /setup-engine or add the plain reference line yourself; DSH does not expand @ imports.`];
    }
    return [];
}
function gapObservations(workspace, config) {
    const linesOut = [];
    const root = workspace.root;
    const rows = readEngineTable(join(root, '.dsh/engines/engines.tsv'));
    const engine = scalarAt(config.base.data, 'engine.name');
    const workflow = resolveSetting(config, 'modes.workflow').value || 'standard';
    const codeResolution = resolveCodeRoot(config, rows);
    const designRecord = existsSync(join(root, 'design/gdd/game-concept.md')) || existsSync(join(root, 'design/game-brief.md'));
    let anySource = false;
    for (const dir of ['src', 'Assets', 'Source']) {
        if (!existsSync(join(root, dir)))
            continue;
        if (walk(root, join(root, dir), { limit: 1 }).some((entry) => isSourceFile(entry.relative))) {
            anySource = true;
            break;
        }
    }
    const namedRoot = scalarAt(config.base.data, 'engine.code_root') !== undefined;
    const fresh = engine === undefined && !namedRoot && !designRecord && !anySource;
    if (fresh) {
        linesOut.push('Project state: fresh project — no engine configured, no design record and no source code yet. Suggest /start as the next step.');
        return { lines: linesOut, fresh };
    }
    if (codeResolution.status === 'invalid') {
        linesOut.push(`[!] Code root: NOT ASSESSED (${codeResolution.reason ?? 'invalid'}). Fix engine.code_root in project.yaml or remove it to use the engine folder.`);
    }
    const docChecks = workflow !== 'minimal';
    if (!docChecks && codeResolution.status === 'unset' && ['src', 'Assets', 'Source'].some((dir) => existsSync(join(root, dir)))) {
        // Minimal does not require design/architecture documents, so an unresolved code root is not a gap.
    }
    let sourceFiles = [];
    if (codeResolution.status === 'ok' && codeResolution.root !== undefined) {
        const directory = join(root, codeResolution.root);
        if (existsSync(directory)) {
            sourceFiles = walk(root, directory, { skipFramework: codeResolution.root === '.', limit: 5000 }).filter((entry) => isSourceFile(entry.relative));
        }
    }
    if (docChecks && codeResolution.status === 'unset' && ['src', 'Assets', 'Source'].some((dir) => existsSync(join(root, dir)))) {
        linesOut.push('[!] NOT CHECKED: code exists but no code root resolves (engine.name unset and the tree is ambiguous). Design/architecture checks did not run; run /setup-engine or set engine.name in project.yaml.');
    }
    const designGdd = join(root, 'design/gdd');
    const gddFiles = existsSync(designGdd) ? readdirSync(designGdd, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.md')).length : 0;
    if (docChecks && sourceFiles.length > 50 && gddFiles < 5) {
        linesOut.push(`GAP: substantial codebase (${sourceFiles.length} source files) but sparse design docs (${gddFiles} GDD files). Suggest /reverse-document design ${codeResolution.root ?? '<code root>'}/[system].`);
    }
    const prototypes = join(root, 'prototypes');
    if (existsSync(prototypes)) {
        const undocumented = [];
        try {
            for (const entry of readdirSync(prototypes, { withFileTypes: true })) {
                if (!entry.isDirectory())
                    continue;
                const dir = join(prototypes, entry.name);
                if (!['README.md', 'CONCEPT.md', 'brief.md'].some((name) => existsSync(join(dir, name))))
                    undocumented.push(entry.name);
            }
        }
        catch {
            // Unreadable prototypes directory is ignored.
        }
        if (undocumented.length > 0) {
            linesOut.push(`GAP: undocumented prototype(s): ${undocumented.map((name) => `prototypes/${name}/`).join(', ')} (no README, CONCEPT doc or brief). Suggest /reverse-document concept prototypes/<name>.`);
        }
    }
    if (docChecks && codeResolution.status === 'ok' && codeResolution.root !== undefined) {
        const codeDir = join(root, codeResolution.root);
        if (existsSync(join(codeDir, 'core')) || existsSync(join(codeDir, 'engine'))) {
            const adrDir = join(root, 'docs/architecture');
            const adrCount = existsSync(adrDir) ? walk(root, adrDir).filter((entry) => entry.relative.endsWith('.md')).length : 0;
            if (!existsSync(adrDir))
                linesOut.push('GAP: core engine/systems exist but no docs/architecture/ directory. Create it and run /architecture-decision.');
            else if (adrCount < 3)
                linesOut.push(`GAP: core systems exist but only ${adrCount} ADR(s) are documented. Suggest /reverse-document architecture ${codeResolution.root}/core/[system].`);
        }
        const gameplayDir = join(codeDir, 'gameplay');
        if (existsSync(gameplayDir)) {
            try {
                for (const entry of readdirSync(gameplayDir, { withFileTypes: true })) {
                    if (!entry.isDirectory())
                        continue;
                    const dir = join(gameplayDir, entry.name);
                    const count = walk(root, dir, { limit: 1000 }).length;
                    if (count >= 5 && !existsSync(join(root, `design/gdd/${entry.name}-system.md`)) && !existsSync(join(root, `design/gdd/${entry.name}.md`))) {
                        linesOut.push(`GAP: gameplay system '${codeResolution.root}/gameplay/${entry.name}/' (${count} files) has no design doc. Expected design/gdd/${entry.name}-system.md or design/gdd/${entry.name}.md. Suggest /reverse-document design ${codeResolution.root}/gameplay/${entry.name}.`);
                    }
                }
            }
            catch {
                // Ignore unreadable gameplay folder.
            }
        }
    }
    if (sourceFiles.length > 100 && !existsSync(join(root, 'production/sprints')) && !existsSync(join(root, 'production/milestones'))) {
        linesOut.push(`GAP: large codebase (${sourceFiles.length} files) but no production planning. Suggest /sprint-plan or create production/sprints or production/milestones.`);
    }
    if (workflow !== 'minimal') {
        const stage = scalarAt(config.base.data, 'project.stage') ?? readOptional(join(root, 'production/stage.txt'))?.split(/\r?\n/u).find((line) => line.trim().length > 0)?.trim();
        if (stage !== undefined && ['Concept', 'Pre-Production'].includes(stage)) {
            const stories = walk(root, join(root, 'production/epics'), { limit: 5000 }).filter((entry) => /(?:^|\/)story-[^/]+\.md$/u.test(entry.relative)).length;
            if (stories > 0 && sourceFiles.length > 0) {
                linesOut.push(`GAP: project.stage says '${stage}', but ${stories} stories and ${sourceFiles.length} source files exist. The stage advances only on /gate-check; this observation never writes it. Suggest /gate-check.`);
            }
        }
    }
    return { lines: linesOut, fresh };
}
/** Read-only orientation lines appended to the initialized workspace context. */
export function buildOrientation(workspace, options = {}) {
    try {
        const root = workspace.root;
        const config = cachedStudioConfig(root);
        const out = [];
        let branch;
        if (options.git !== false) {
            const branchResult = gitOutput(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
            if (branchResult !== undefined && branchResult.length > 0) {
                branch = branchResult;
                out.push(`Git branch: ${branch}`);
                const log = gitOutput(root, ['log', '--oneline', '-5']);
                const recent = log === undefined ? [] : log.split('\n').filter((line) => line.length > 0);
                if (recent.length > 0)
                    out.push('Recent commits:', ...recent.map((line) => `  ${line}`));
            }
        }
        else {
            const head = readOptional(join(root, '.git/HEAD'));
            const match = head === undefined ? null : /^ref:\s*refs\/heads\/(.+)$/u.exec(head.trim());
            if (match?.[1] !== undefined) {
                branch = match[1].trim();
                out.push(`Git branch: ${branch}`);
            }
        }
        const reviewMode = resolveSetting(config, 'modes.review_mode');
        out.push(`Review mode: ${reviewMode.value || 'solo'} (${reviewMode.source})`);
        if (config.notes.length > 0)
            out.push(`[!] Config notes: ${config.notes.join('; ')}`);
        const stageYaml = scalarAt(config.base.data, 'project.stage');
        const stageTxt = readOptional(join(root, 'production/stage.txt'))?.split(/\r?\n/u).find((line) => line.trim().length > 0)?.trim();
        if (stageYaml !== undefined && stageTxt !== undefined && stageYaml !== stageTxt) {
            out.push(`[!] Stage sources disagree: project.yaml project.stage is ${stageYaml} (authoritative) while production/stage.txt is ${stageTxt} (legacy mirror). Do not hand-edit either to silence this; only /gate-check advances a stage.`);
        }
        const sprint = latestByMtime(join(root, 'production/sprints'), (name) => /^sprint-.*\.md$/u.test(name));
        if (sprint !== undefined)
            out.push(`Active sprint: ${sprint.replace(/\.md$/u, '')}`);
        const milestone = latestByMtime(join(root, 'production/milestones'), (name) => name.endsWith('.md'));
        if (milestone !== undefined)
            out.push(`Active milestone: ${milestone.replace(/\.md$/u, '')}`);
        out.push(...engineReferenceObservation(workspace, config));
        const gaps = gapObservations(workspace, config);
        out.push(...gaps.lines);
        if (sessionStateEnabled(config) && !gaps.fresh)
            out.push(...checkpointPreview(workspace, branch));
        return out;
    }
    catch {
        return [];
    }
}
//# sourceMappingURL=orientation.js.map