/** Coverage audit over the selected DSH catalog and workspace copy. */
import { existsSync, statSync } from 'node:fs';
import { inspectQaHistory, loadQaCatalog, referenceSkillNames, resolveInside } from './assets.js';
import { listAgentNames, listSkillNames } from './targets.js';
export function historyKey(kind, name) {
    return `${kind}:${name}`;
}
function rowFromHistory(row, entry) {
    if (entry === undefined)
        return row;
    return {
        ...row,
        ...(entry.static === undefined ? {} : { lastStatic: entry.static.date, lastStaticResult: entry.static.result }),
        ...(entry.spec === undefined ? {} : { lastSpec: entry.spec.date, lastSpecResult: entry.spec.result }),
        ...(entry.category === undefined ? {} : { lastCategory: entry.category.date, lastCategoryResult: entry.category.result }),
    };
}
export function runQaAudit(env) {
    const catalog = loadQaCatalog(env.assetsDir);
    const inspection = inspectQaHistory(env);
    const history = inspection.history;
    const liveSkills = listSkillNames(env.skillsDir);
    const liveAgents = listAgentNames(env.agentsDir);
    const aliasNames = new Set(catalog.aliases.map((alias) => alias.name));
    const referenceNames = referenceSkillNames(env);
    const catalogSkills = new Map(catalog.skills.map((entry) => [entry.name, entry]));
    const catalogAgents = new Map(catalog.agents.map((entry) => [entry.name, entry]));
    const skills = [];
    for (const entry of catalog.skills) {
        const present = liveSkills.includes(entry.name);
        const specPath = resolveInside(env.assetsDir, entry.spec);
        const hasSpec = specPath !== undefined && existsSync(specPath) && statSync(specPath).isFile();
        const base = {
            name: entry.name, kind: 'skill', catalogued: true, category: entry.category, priority: entry.priority,
            hasSpec, specPath: entry.spec, present,
        };
        skills.push(rowFromHistory(base, history.entries[historyKey('skill', entry.name)]));
    }
    const missingFromCatalog = [];
    for (const name of liveSkills) {
        if (catalogSkills.has(name) || aliasNames.has(name) || referenceNames.has(name))
            continue;
        missingFromCatalog.push(name);
        skills.push({ name, kind: 'skill', catalogued: false, hasSpec: false, present: true });
    }
    const agents = [];
    for (const entry of catalog.agents) {
        const present = liveAgents.includes(entry.name);
        const specPath = resolveInside(env.assetsDir, entry.spec);
        const hasSpec = specPath !== undefined && existsSync(specPath) && statSync(specPath).isFile();
        const base = {
            name: entry.name, kind: 'agent', catalogued: true, category: entry.category,
            hasSpec, specPath: entry.spec, present,
        };
        agents.push(rowFromHistory(base, history.entries[historyKey('agent', entry.name)]));
    }
    for (const name of liveAgents) {
        if (catalogAgents.has(name))
            continue;
        missingFromCatalog.push(name);
        agents.push({ name, kind: 'agent', catalogued: false, hasSpec: false, present: true });
    }
    const missingTargets = [
        ...catalog.skills.filter((entry) => !liveSkills.includes(entry.name)).map((entry) => entry.name),
        ...catalog.agents.filter((entry) => !liveAgents.includes(entry.name)).map((entry) => entry.name),
    ];
    const missingSpecs = [
        ...catalog.skills.filter((entry) => {
            const path = resolveInside(env.assetsDir, entry.spec);
            return path === undefined || !existsSync(path) || !statSync(path).isFile();
        }).map((entry) => entry.name),
        ...catalog.agents.filter((entry) => {
            const path = resolveInside(env.assetsDir, entry.spec);
            return path === undefined || !existsSync(path) || !statSync(path).isFile();
        }).map((entry) => entry.name),
    ];
    const aliases = catalog.aliases.filter((alias) => liveSkills.includes(alias.name));
    return {
        mode: 'audit', scope: env.scope, root: env.root, assets: env.assetsDir,
        historyStatus: inspection.status,
        ...(inspection.reason === undefined ? {} : { historyError: inspection.reason }),
        skills, agents, aliases, missingFromCatalog, missingTargets, missingSpecs,
        counts: {
            skills: skills.length, agents: agents.length,
            skillSpecs: skills.filter((row) => row.hasSpec).length,
            agentSpecs: agents.filter((row) => row.hasSpec).length,
            aliases: aliases.length,
        },
    };
}
function coverage(written, total) {
    const pct = total === 0 ? 0 : Math.round((written / total) * 100);
    return `${written}/${total} (${pct}%)`;
}
export function formatAuditReport(report) {
    const lines = [];
    lines.push('=== Skill Test Coverage Audit ===', `Scope: ${report.scope}`, `Root: ${report.root}`, `Assets: ${report.assets}`, '');
    if (report.historyStatus !== 'ok' && report.historyStatus !== 'absent') {
        lines.push(`History warning: ${report.historyStatus}${report.historyError === undefined ? '' : ` (${report.historyError})`} — saved results are hidden until the history file is repaired`, '');
    }
    const never = (value) => value === undefined || value.length === 0 ? 'never' : value;
    lines.push(`SKILLS (${report.counts.skills} total)`);
    lines.push(`Specs written: ${coverage(report.counts.skillSpecs, report.counts.skills)} | Aliases exempt: ${report.counts.aliases}`);
    lines.push('Skill                  | Cat       | Has Spec | Last Static | S.Result    | Last Spec  | Spec Result | Last Cat   | Cat Result  | Priority');
    for (const row of report.skills) {
        lines.push([
            row.name.padEnd(22), (row.category ?? '—').padEnd(9), (row.hasSpec ? 'YES' : 'NO').padEnd(8),
            never(row.lastStatic).padEnd(11), (row.lastStaticResult ?? '—').padEnd(11), never(row.lastSpec).padEnd(10),
            (row.lastSpecResult ?? '—').padEnd(11), never(row.lastCategory).padEnd(10), (row.lastCategoryResult ?? '—').padEnd(11),
            row.priority ?? '—',
        ].join(' | '));
    }
    lines.push('', `AGENTS (${report.counts.agents} total)`);
    lines.push(`Agent specs written: ${coverage(report.counts.agentSpecs, report.counts.agents)}`);
    lines.push('Agent                  | Category   | Has Spec | Last Spec  | Result      | Last Cat   | Cat Result');
    for (const row of report.agents) {
        lines.push([
            row.name.padEnd(22), (row.category ?? '—').padEnd(10), (row.hasSpec ? 'YES' : 'NO').padEnd(8),
            never(row.lastSpec).padEnd(10), (row.lastSpecResult ?? '—').padEnd(11), never(row.lastCategory).padEnd(10), row.lastCategoryResult ?? '—',
        ].join(' | '));
    }
    if (report.aliases.length > 0) {
        lines.push('', `Aliases (intentional, excluded from coverage gaps): ${report.aliases.map((alias) => `${alias.name} -> ${alias.target}`).join(', ')}`);
    }
    if (report.missingFromCatalog.length > 0)
        lines.push('', `Live entries missing from catalog: ${report.missingFromCatalog.join(', ')}`);
    if (report.missingTargets.length > 0)
        lines.push('', `Catalogued entries missing from this scope: ${report.missingTargets.join(', ')}`);
    if (report.missingSpecs.length > 0)
        lines.push('', `Catalogued entries with missing specs: ${report.missingSpecs.join(', ')}`);
    if (report.missingFromCatalog.length === 0 && report.missingTargets.length === 0 && report.missingSpecs.length === 0) {
        lines.push('', 'Catalog coverage: complete for this scope.');
    }
    lines.push('', 'Next: use `/skill-test static all` for deterministic DSH checks, `/skill-test spec <name>` or `/skill-test category <name|all>` for semantic review.');
    return lines.join('\n') + '\n';
}
//# sourceMappingURL=audit.js.map