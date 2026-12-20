/** Build the complete read-only context for spec and category review. */
import { closeSync, lstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { TextDecoder } from 'node:util';
import { findCatalogEntry, isInside, loadQaCatalog, QA_CATEGORY_VERDICTS, QA_SPEC_VERDICTS, readRubricSection, resolveInside, } from './assets.js';
import { QA_LIMITS, trimUtf8 } from './limits.js';
import { readAgentTarget, readSkillTarget } from './targets.js';
const fatalDecoder = new TextDecoder('utf-8', { fatal: true });
const lenientDecoder = new TextDecoder('utf-8');
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function errnoCode(error) {
    return error?.code;
}
/** Read optional project guidance with containment, size and binary checks. */
function readContextFile(path, role, containmentRoot) {
    let linkStat;
    try {
        linkStat = lstatSync(path);
    }
    catch (error) {
        if (errnoCode(error) === 'ENOENT' || errnoCode(error) === 'ENOTDIR')
            return {};
        return { issue: { path, kind: 'unreadable', severity: 'error', message: `cannot inspect ${role} file: ${errorMessage(error)}` } };
    }
    if (!isInside(containmentRoot, path)) {
        return { issue: { path, kind: 'outside-root', severity: 'error', message: `${role} file is outside its root and was not read` } };
    }
    let fileStat;
    try {
        fileStat = statSync(path);
    }
    catch (error) {
        return { issue: { path, kind: 'unreadable', severity: 'error', message: `cannot inspect ${role} file: ${errorMessage(error)}` } };
    }
    if (linkStat.isSymbolicLink() && !fileStat.isFile()) {
        return { issue: { path, kind: 'outside-root', severity: 'error', message: `${role} symbolic link does not resolve to a readable file` } };
    }
    if (!fileStat.isFile()) {
        return { issue: { path, kind: 'non-regular', severity: 'error', message: `${role} path is not a regular file and was not read` } };
    }
    const limit = QA_LIMITS.contextFileBytes;
    let descriptor;
    try {
        descriptor = openSync(path, 'r');
        const readSize = Math.min(fileStat.size, limit + 1);
        const buffer = Buffer.alloc(Math.max(1, readSize));
        const bytesRead = readSync(descriptor, buffer, 0, readSize, 0);
        const slice = buffer.subarray(0, bytesRead);
        if (slice.includes(0)) {
            return { issue: { path, kind: 'binary', severity: 'error', message: `${role} file contains binary content and was skipped` } };
        }
        if (fileStat.size > limit) {
            const decoded = lenientDecoder.decode(slice);
            const trimmed = trimUtf8(decoded, limit, `${role} file`);
            return {
                file: { path, role, content: trimmed.content },
                issue: { path, kind: 'truncated', severity: 'truncated', message: `${role} file is ${fileStat.size} bytes, exceeding the ${limit}-byte limit; content was visibly truncated` },
            };
        }
        let content;
        try {
            content = fatalDecoder.decode(slice);
        }
        catch {
            return { issue: { path, kind: 'binary', severity: 'error', message: `${role} file is not valid UTF-8 text and was skipped` } };
        }
        return { file: { path, role, content } };
    }
    catch (error) {
        return { issue: { path, kind: 'unreadable', severity: 'error', message: `cannot read ${role} file: ${errorMessage(error)}` } };
    }
    finally {
        if (descriptor !== undefined) {
            try {
                closeSync(descriptor);
            }
            catch { /* read-only descriptor cleanup */ }
        }
    }
}
/** Read a required target document within a hard byte budget. */
function readTargetDocument(path, limit, budgetLabel) {
    let fileStat;
    try {
        fileStat = statSync(path);
    }
    catch (error) {
        throw new Error(`cannot read ${budgetLabel}: ${errorMessage(error)}`);
    }
    if (!fileStat.isFile())
        throw new Error(`${budgetLabel} is not a regular file`);
    if (fileStat.size > limit)
        throw new Error(`${budgetLabel} is ${fileStat.size} bytes, exceeding the ${limit}-byte limit`);
    let buffer;
    try {
        buffer = readFileSync(path);
    }
    catch (error) {
        throw new Error(`cannot read ${budgetLabel}: ${errorMessage(error)}`);
    }
    if (buffer.includes(0))
        throw new Error(`${budgetLabel} contains binary content and cannot be reviewed as text`);
    try {
        return fatalDecoder.decode(buffer);
    }
    catch {
        throw new Error(`${budgetLabel} is not valid UTF-8 text`);
    }
}
export function buildQaContext(env, name, evaluation) {
    const catalog = loadQaCatalog(env.assetsDir);
    const alias = catalog.aliases.find((item) => item.name === name);
    if (alias !== undefined)
        throw new Error(`'${name}' is an intentional alias of '${alias.target}'. Review '${alias.target}' instead.`);
    const entry = findCatalogEntry(catalog, name);
    if (entry === undefined)
        throw new Error(`'${name}' has no QA catalog entry in the ${env.scope} scope.`);
    const kind = catalog.skills.some((item) => item.name === name) ? 'skill' : 'agent';
    const target = [];
    const issues = [];
    if (kind === 'skill') {
        const skill = readSkillTarget(env.skillsDir, name);
        if (skill === undefined)
            throw new Error(`skill '${name}' was not found under ${env.skillsDir}`);
        issues.push(...skill.issues);
        target.push({ path: skill.skillPath, role: 'skill', content: readTargetDocument(skill.skillPath, QA_LIMITS.skillFileBytes, `skill '${name}'`) });
        for (const ref of skill.references)
            target.push({ path: ref.path, role: 'reference', content: ref.content });
    }
    else {
        const agent = readAgentTarget(env.agentsDir, name);
        if (agent === undefined)
            throw new Error(`role card '${name}' was not found under ${env.agentsDir}`);
        target.push({ path: agent.path, role: 'role-card', content: readTargetDocument(agent.path, QA_LIMITS.skillFileBytes, `role card '${name}'`) });
    }
    const context = [];
    const add = (path, role, containmentRoot) => {
        const result = readContextFile(path, role, containmentRoot);
        if (result.file !== undefined)
            context.push(result.file);
        if (result.issue !== undefined)
            issues.push(result.issue);
    };
    add(resolve(env.root, 'AGENTS.md'), 'project-instructions', env.root);
    add(resolve(env.docsDir, 'studio-rules.md'), 'studio-rules', env.docsDir);
    const specPath = resolveInside(env.assetsDir, entry.spec);
    if (specPath === undefined)
        throw new Error(`invalid spec path for '${name}': ${entry.spec}`);
    const rubricCategory = kind === 'skill' && name === 'ux-review' ? 'review' : entry.category;
    let usedBytes = 0;
    const consume = (content, label) => {
        const bytes = Buffer.byteLength(content);
        if (usedBytes + bytes <= QA_LIMITS.totalContextBytes) {
            usedBytes += bytes;
            return { content };
        }
        const remaining = Math.max(0, QA_LIMITS.totalContextBytes - usedBytes);
        if (remaining === 0) {
            return { content: '', issue: { path: label, kind: 'oversized', severity: 'truncated', message: `total context budget of ${QA_LIMITS.totalContextBytes} bytes reached; ${label} was omitted` } };
        }
        const trimmed = trimUtf8(content, remaining, label);
        usedBytes += trimmed.bytes;
        return {
            content: trimmed.content,
            issue: { path: label, kind: 'oversized', severity: 'truncated', message: `total context budget of ${QA_LIMITS.totalContextBytes} bytes reached; ${label} was visibly truncated` },
        };
    };
    const fitTarget = target.map((file) => {
        const fitted = consume(file.content, file.path);
        if (fitted.issue !== undefined)
            issues.push({ ...fitted.issue, ...(file.role === 'reference' ? { relativePath: file.path.slice(file.path.lastIndexOf('references')) } : {}) });
        return { ...file, content: fitted.content };
    });
    const fitContext = context.map((file) => {
        const fitted = consume(file.content, file.path);
        if (fitted.issue !== undefined)
            issues.push(fitted.issue);
        return { ...file, content: fitted.content };
    });
    if (evaluation === 'spec') {
        let specStat;
        try {
            specStat = statSync(specPath);
        }
        catch {
            throw new Error(`spec file missing for '${name}' at ${entry.spec}`);
        }
        if (!specStat.isFile())
            throw new Error(`spec file missing for '${name}' at ${entry.spec}`);
        const rawSpec = readTargetDocument(specPath, QA_LIMITS.specFileBytes, `spec file for '${name}'`);
        const fittedSpec = consume(rawSpec, specPath);
        if (fittedSpec.issue !== undefined)
            issues.push(fittedSpec.issue);
        const complete = !issues.some((issue) => issue.severity !== 'skipped');
        return {
            mode: 'context', scope: env.scope, root: env.root, name, kind, evaluation, category: entry.category, rubricCategory,
            complete, issues,
            target: fitTarget, context: fitContext, spec: { path: specPath, content: fittedSpec.content },
            verdicts: QA_SPEC_VERDICTS,
            note: 'Evaluate each static assertion, case assertion (or expected-behavior bullet when no assertion list exists), and protocol item. This is a read of written instructions, not a runtime execution.',
        };
    }
    const rubric = readRubricSection(env.assetsDir, rubricCategory, kind);
    const fittedRubric = consume(rubric.section, rubric.path);
    if (fittedRubric.issue !== undefined)
        issues.push({ ...fittedRubric.issue, relativePath: 'quality-rubric.md' });
    const complete = !issues.some((issue) => issue.severity !== 'skipped');
    return {
        mode: 'context', scope: env.scope, root: env.root, name, kind, evaluation, category: entry.category, rubricCategory,
        complete, issues,
        target: fitTarget, context: fitContext, rubric: { ...rubric, section: fittedRubric.content },
        verdicts: QA_CATEGORY_VERDICTS,
        note: 'Evaluate every metric in the extracted rubric section. This is a read of written instructions, not a runtime execution.',
    };
}
function fence(content, language) {
    const ticks = '`'.repeat(Math.max(3, ...[...content.matchAll(/`+/gu)].map((m) => (m[0]?.length ?? 0) + 1)));
    return `${ticks}${language}\n${content.trimEnd()}\n${ticks}`;
}
export function formatContextReport(report) {
    const lines = [];
    lines.push(`=== QA ${report.evaluation === 'spec' ? 'Spec' : 'Category'} Context: ${report.kind === 'skill' ? '/' : ''}${report.name} ===`);
    lines.push(`Scope: ${report.scope}`, `Role: ${report.kind}`, `Catalog category: ${report.category}`, `Rubric category: ${report.rubricCategory}`);
    lines.push(`Context completeness: ${report.complete ? 'complete' : `INCOMPLETE (${report.issues.filter((issue) => issue.severity !== 'skipped').length} issue(s); do not treat partial evidence as a complete review)`}`);
    if (report.issues.length > 0) {
        lines.push('Evidence issues:');
        for (const issue of report.issues)
            lines.push(`- [${issue.severity}:${issue.kind}] ${issue.relativePath ?? issue.path}: ${issue.message}`);
    }
    lines.push(`Allowed result values: ${report.verdicts.join(', ')}`, `Note: ${report.note}`, '');
    for (const file of report.target) {
        lines.push(`## Target: ${file.path} (${file.role})`, '', fence(file.content, 'markdown'), '');
    }
    for (const file of report.context) {
        lines.push(`## Project context: ${file.path} (${file.role})`, '', fence(file.content, 'markdown'), '');
    }
    if (report.spec !== undefined)
        lines.push(`## Spec: ${report.spec.path}`, '', fence(report.spec.content, 'markdown'), '');
    if (report.rubric !== undefined)
        lines.push(`## Rubric section: ${report.rubric.category} (${report.rubric.path})`, '', fence(report.rubric.section, 'markdown'), '');
    return lines.join('\n');
}
//# sourceMappingURL=context.js.map