/** Build the complete read-only context for spec and category review. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { findCatalogEntry, loadQaCatalog, QA_CATEGORY_VERDICTS, QA_SPEC_VERDICTS, readRubricSection, resolveInside, } from './assets.js';
import { readAgentTarget, readSkillTarget } from './targets.js';
function readIfFile(path, role) {
    if (!existsSync(path))
        return undefined;
    try {
        return { path, role, content: readFileSync(path, 'utf8') };
    }
    catch {
        return undefined;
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
    if (kind === 'skill') {
        const skill = readSkillTarget(env.skillsDir, name);
        if (skill === undefined)
            throw new Error(`skill '${name}' was not found under ${env.skillsDir}`);
        target.push({ path: skill.skillPath, role: 'skill', content: readFileSync(skill.skillPath, 'utf8') });
        for (const ref of skill.references)
            target.push({ path: ref.path, role: 'reference', content: ref.content });
    }
    else {
        const agent = readAgentTarget(env.agentsDir, name);
        if (agent === undefined)
            throw new Error(`role card '${name}' was not found under ${env.agentsDir}`);
        target.push({ path: agent.path, role: 'role-card', content: readFileSync(agent.path, 'utf8') });
    }
    const context = [];
    const add = (path, role) => {
        const file = readIfFile(path, role);
        if (file !== undefined)
            context.push(file);
    };
    add(resolve(env.root, 'AGENTS.md'), 'project-instructions');
    add(resolve(env.docsDir, 'studio-rules.md'), 'studio-rules');
    const specPath = resolveInside(env.assetsDir, entry.spec);
    if (specPath === undefined)
        throw new Error(`invalid spec path for '${name}': ${entry.spec}`);
    const rubricCategory = kind === 'skill' && name === 'ux-review' ? 'review' : entry.category;
    if (evaluation === 'spec') {
        if (!existsSync(specPath))
            throw new Error(`spec file missing for '${name}' at ${entry.spec}`);
        return {
            mode: 'context', scope: env.scope, root: env.root, name, kind, evaluation, category: entry.category, rubricCategory,
            target, context, spec: { path: specPath, content: readFileSync(specPath, 'utf8') },
            verdicts: QA_SPEC_VERDICTS,
            note: 'Evaluate each static assertion, case assertion (or expected-behavior bullet when no assertion list exists), and protocol item. This is a read of written instructions, not a runtime execution.',
        };
    }
    const rubric = readRubricSection(env.assetsDir, rubricCategory, kind);
    return {
        mode: 'context', scope: env.scope, root: env.root, name, kind, evaluation, category: entry.category, rubricCategory,
        target, context, rubric,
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