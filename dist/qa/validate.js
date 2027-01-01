/** Integrity validation for the packaged native QA assets. */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadQaCatalog, QA_AGENT_CATEGORIES, QA_SKILL_CATEGORIES, readRubricSection, referenceSkillNames, resolveInside, toPosix, } from './assets.js';
import { QA_LIMITS } from './limits.js';
import { listAgentNames, listSkillNames } from './targets.js';
export const QA_EXPECTED = {
    skills: 75,
    agents: 49,
    specs: 124,
    templates: 2,
    skillMetrics: 40,
    agentMetrics: 17,
    skillCases: 541,
    agentCases: 257,
};
const FORBIDDEN_ASSET_TOKENS = [
    { label: 'upstream runtime path', pattern: /\.claude\//u },
    { label: 'upstream instruction filename', pattern: /\bCLAUDE\.md\b/u },
    { label: 'upstream question tool', pattern: /\bAskUserQuestion\b/u },
    { label: 'upstream tool token', pattern: /\b(?:TodoWrite|WebSearch|WebFetch|TaskCreate|TaskGet|TaskUpdate|TaskList)\b/u },
    { label: 'removed skill frontmatter key', pattern: /\b(?:allowed-tools|argument-hint)\b/u },
    { label: 'removed fork context', pattern: /\bcontext:\s*fork\b/u },
    { label: 'upstream model or tool grant', pattern: /\bmodel:\s*(?:opus|sonnet|haiku|inherit)\b|\btools:\s*(?:Read|Write|Edit|Glob|Grep|Bash|Agent)\b|\b(?:disallowedTools|maxTurns|permissionMode):/u },
    { label: 'upstream model tier', pattern: /\b(?:Sonnet|Haiku|Opus)(?:[- ](?:tier|model))?\b/iu },
    { label: 'removed YAML helper', pattern: /\byaml-helper(?:\.sh)?\b|\b(?:get_effective_yaml_key|resolve_setting|get_yaml_key|is_locally_overridable|validate_enum_value|resolve_config)\b/u },
    { label: 'bare Agent delegation', pattern: /\bvia\s+(?:the\s+)?`?Agent`?\b/u },
    { label: 'upstream subagent selector', pattern: /\bsubagent_type\b/u },
    { label: 'upstream argument variable', pattern: /\$ARGUMENTS\b/u },
    { label: 'upstream runtime variable', pattern: /\$\{?CLAUDE_[A-Z_]+\}?/u },
    { label: 'upstream Agent tool token', pattern: /`Agent`|\bAgent tool\b|\bAgent calls\b/u },
    { label: 'upstream framework directory', pattern: /\bstudio-tests\/|CCGS Skill Testing Framework/u },
    { label: 'upstream brand in runtime guidance', pattern: /\bClaude(?: Code)?\b(?!-Code-Game-Studios)/u },
];
function readdirFiles(root) {
    const files = [];
    const walk = (dir) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        }
        catch {
            return;
        }
        for (const entry of entries) {
            const full = join(dir, entry.name);
            if (entry.isDirectory())
                walk(full);
            else if (entry.isFile())
                files.push(full);
        }
    };
    walk(root);
    return files;
}
function countCases(text) {
    return [...text.matchAll(/^### Case \d+[a-z]?\b/gmu)].length;
}
/** Validate catalog, specs, rubric, templates, attribution, and packaged target coverage. */
export function validateQaAssets(env) {
    const issues = [];
    const add = (code, path, message) => { issues.push({ code, path, message }); };
    let catalog;
    try {
        catalog = loadQaCatalog(env.assetsDir);
    }
    catch (error) {
        add('catalog', 'catalog.json', error instanceof Error ? error.message : String(error));
        return { mode: 'validate', scope: env.scope, assets: env.assetsDir, valid: false, issues, counts: { skills: 0, agents: 0, specs: 0, templates: 0, rubricMetrics: 0 } };
    }
    if (catalog.skills.length !== QA_EXPECTED.skills)
        add('catalog-count', 'catalog.json', `expected ${QA_EXPECTED.skills} skills, found ${catalog.skills.length}`);
    if (catalog.agents.length !== QA_EXPECTED.agents)
        add('catalog-count', 'catalog.json', `expected ${QA_EXPECTED.agents} agents, found ${catalog.agents.length}`);
    const names = new Set();
    for (const entry of [...catalog.skills, ...catalog.agents]) {
        if (names.has(entry.name))
            add('duplicate-name', 'catalog.json', `duplicate catalog name ${entry.name}`);
        names.add(entry.name);
    }
    for (const entry of catalog.skills) {
        if (!QA_SKILL_CATEGORIES.includes(entry.category))
            add('category', 'catalog.json', `${entry.name}: unknown skill category ${entry.category}`);
        if (!entry.spec.startsWith('specs/skills/') || !entry.spec.endsWith(`${entry.name}.md`))
            add('spec-path', 'catalog.json', `${entry.name}: unexpected skill spec path ${entry.spec}`);
    }
    for (const entry of catalog.agents) {
        if (!QA_AGENT_CATEGORIES.includes(entry.category))
            add('category', 'catalog.json', `${entry.name}: unknown agent category ${entry.category}`);
        if (!entry.spec.startsWith('specs/agents/') || !entry.spec.endsWith(`${entry.name}.md`))
            add('spec-path', 'catalog.json', `${entry.name}: unexpected agent spec path ${entry.spec}`);
    }
    const aliasNames = new Set();
    for (const alias of catalog.aliases) {
        if (aliasNames.has(alias.name))
            add('alias', 'catalog.json', `duplicate alias ${alias.name}`);
        aliasNames.add(alias.name);
        if (!catalog.skills.some((entry) => entry.name === alias.target))
            add('alias', 'catalog.json', `${alias.name}: target ${alias.target} is not a canonical skill`);
        if (names.has(alias.name))
            add('alias', 'catalog.json', `${alias.name}: alias collides with a canonical entry`);
    }
    if (catalog.aliases.length !== 3)
        add('alias-count', 'catalog.json', `expected 3 intentional aliases, found ${catalog.aliases.length}`);
    const specPaths = [];
    let totalCases = 0;
    let skillCases = 0;
    let agentCases = 0;
    for (const entry of [...catalog.skills, ...catalog.agents]) {
        const kind = catalog.skills.some((item) => item.name === entry.name) ? 'skill' : 'agent';
        const specPath = resolveInside(env.assetsDir, entry.spec);
        if (specPath === undefined) {
            add('spec-path', entry.spec, `${entry.name}: path escapes QA assets`);
            continue;
        }
        specPaths.push(specPath);
        if (!existsSync(specPath) || !statSync(specPath).isFile()) {
            add('spec-missing', entry.spec, `${entry.name}: spec file is missing`);
            continue;
        }
        const text = readFileSync(specPath, 'utf8');
        for (const heading of ['## Static Assertions (Structural)', '## Test Cases', '## Protocol Compliance']) {
            if (!text.includes(heading))
                add('spec-shape', entry.spec, `${entry.name}: missing ${heading}`);
        }
        if (kind === 'skill' && !text.includes('## Fixture Defaults'))
            add('spec-shape', entry.spec, `${entry.name}: skill spec missing Fixture Defaults`);
        const cases = countCases(text);
        totalCases += cases;
        if (kind === 'skill')
            skillCases += cases;
        else
            agentCases += cases;
        if (cases < 5)
            add('case-count', entry.spec, `${entry.name}: expected at least 5 cases, found ${cases}`);
        if (kind === 'agent' && /\bModel tier\b|\btools:\s/.test(text))
            add('agent-static', entry.spec, `${entry.name}: still asserts an upstream model tier or tool grant`);
        if (kind === 'skill' && /\b(?:argument-hint|allowed-tools)\b/.test(text))
            add('skill-static', entry.spec, `${entry.name}: still asserts upstream frontmatter fields`);
        for (const token of FORBIDDEN_ASSET_TOKENS) {
            if (token.pattern.test(text))
                add('stale-token', entry.spec, `${entry.name}: contains ${token.label}`);
        }
    }
    if (specPaths.length !== QA_EXPECTED.specs)
        add('spec-count', 'specs', `expected ${QA_EXPECTED.specs} catalogued specs, found ${specPaths.length}`);
    if (skillCases !== QA_EXPECTED.skillCases)
        add('case-count', 'specs/skills', `expected ${QA_EXPECTED.skillCases} skill case headings, found ${skillCases}`);
    if (agentCases !== QA_EXPECTED.agentCases)
        add('case-count', 'specs/agents', `expected ${QA_EXPECTED.agentCases} agent case headings, found ${agentCases}`);
    const actualSpecFiles = readdirFiles(join(env.assetsDir, 'specs')).filter((file) => file.endsWith('.md'));
    const expectedSpecSet = new Set(specPaths);
    for (const file of actualSpecFiles)
        if (!expectedSpecSet.has(file))
            add('orphan-spec', toPosix(relative(env.assetsDir, file)), 'spec file has no catalog entry');
    const rubricPath = resolveInside(env.assetsDir, 'quality-rubric.md');
    let rubricMetrics = 0;
    let skillMetrics = 0;
    let agentMetrics = 0;
    if (rubricPath === undefined)
        add('rubric', 'quality-rubric.md', 'rubric path escapes QA assets');
    else if (!existsSync(rubricPath))
        add('rubric', 'quality-rubric.md', 'rubric is missing');
    else {
        const rubricSize = statSync(rubricPath).size;
        if (rubricSize > QA_LIMITS.rubricFileBytes)
            add('rubric', 'quality-rubric.md', `rubric is ${rubricSize} bytes, exceeding the ${QA_LIMITS.rubricFileBytes}-byte limit`);
        else {
            const rubric = readFileSync(rubricPath, 'utf8');
            for (const token of FORBIDDEN_ASSET_TOKENS)
                if (token.pattern.test(rubric))
                    add('stale-token', 'quality-rubric.md', `rubric contains ${token.label}`);
        }
        for (const category of QA_SKILL_CATEGORIES) {
            try {
                const section = readRubricSection(env.assetsDir, category, 'skill');
                const count = [...section.section.matchAll(/^\|\s*\*\*[A-Z]+\d+\s+—/gmu)].length;
                skillMetrics += count;
                if (count === 0)
                    add('rubric', 'quality-rubric.md', `skill category ${category} has no metric rows`);
            }
            catch (error) {
                add('rubric', 'quality-rubric.md', error instanceof Error ? error.message : String(error));
            }
        }
        for (const category of QA_AGENT_CATEGORIES) {
            try {
                const section = readRubricSection(env.assetsDir, category, 'agent');
                const count = [...section.section.matchAll(/^\|\s*\*\*[A-Z]+\d+\s+—/gmu)].length;
                agentMetrics += count;
                if (count === 0)
                    add('rubric', 'quality-rubric.md', `agent category ${category} has no metric rows`);
            }
            catch (error) {
                add('rubric', 'quality-rubric.md', error instanceof Error ? error.message : String(error));
            }
        }
        rubricMetrics = skillMetrics + agentMetrics;
        if (skillMetrics !== QA_EXPECTED.skillMetrics)
            add('rubric-count', 'quality-rubric.md', `expected ${QA_EXPECTED.skillMetrics} skill metrics, found ${skillMetrics}`);
        if (agentMetrics !== QA_EXPECTED.agentMetrics)
            add('rubric-count', 'quality-rubric.md', `expected ${QA_EXPECTED.agentMetrics} agent metrics, found ${agentMetrics}`);
    }
    let templates = 0;
    for (const [key, relativePath] of [['skill', catalog.templates.skill], ['agent', catalog.templates.agent]]) {
        const path = resolveInside(env.assetsDir, relativePath);
        if (path === undefined || !existsSync(path) || !statSync(path).isFile()) {
            add('template', relativePath, `${key} template is missing`);
            continue;
        }
        templates += 1;
        const text = readFileSync(path, 'utf8');
        if (!text.includes('## Static Assertions') || !text.includes('## Test Cases') || !text.includes('## Protocol Compliance'))
            add('template-shape', relativePath, `${key} template is missing required sections`);
        for (const token of FORBIDDEN_ASSET_TOKENS)
            if (token.pattern.test(text))
                add('stale-token', relativePath, `${key} template contains ${token.label}`);
    }
    if (templates !== QA_EXPECTED.templates)
        add('template-count', 'templates', `expected ${QA_EXPECTED.templates} templates, found ${templates}`);
    const attributionPath = resolveInside(env.assetsDir, 'ATTRIBUTION.md');
    if (attributionPath === undefined)
        add('attribution', 'ATTRIBUTION.md', 'attribution path escapes QA assets');
    else if (!existsSync(attributionPath))
        add('attribution', 'ATTRIBUTION.md', 'attribution notice is missing');
    else {
        const attribution = readFileSync(attributionPath, 'utf8');
        for (const required of ['MIT', 'Donchitos', 'Copyright (c) 2026 Donchitos', 'Permission is hereby granted']) {
            if (!attribution.includes(required))
                add('attribution', 'ATTRIBUTION.md', `attribution is missing ${JSON.stringify(required)}`);
        }
    }
    const readmePath = resolveInside(env.assetsDir, 'README.md');
    if (readmePath === undefined)
        add('readme', 'README.md', 'native QA guide path escapes QA assets');
    else if (!existsSync(readmePath))
        add('readme', 'README.md', 'native QA guide is missing');
    if (env.scope === 'package') {
        const liveSkills = listSkillNames(env.skillsDir);
        const liveAgents = listAgentNames(env.agentsDir);
        const referenceSkills = referenceSkillNames(env);
        for (const name of liveSkills) {
            if (!names.has(name) && !aliasNames.has(name) && !referenceSkills.has(name))
                add('target-coverage', 'studio/skills', `packaged skill ${name} is not catalogued`);
        }
        for (const name of liveAgents)
            if (!names.has(name))
                add('target-coverage', 'studio/agents', `packaged role card ${name} is not catalogued`);
        for (const name of names) {
            if (!liveSkills.includes(name) && !liveAgents.includes(name))
                add('target-coverage', 'studio', `catalog entry ${name} has no packaged target`);
        }
    }
    return {
        mode: 'validate', scope: env.scope, assets: env.assetsDir, valid: issues.length === 0, issues,
        counts: { skills: catalog.skills.length, agents: catalog.agents.length, specs: specPaths.length, templates, rubricMetrics },
    };
}
export function formatValidationReport(report) {
    const lines = [
        `QA asset validation: ${report.valid ? 'PASS' : 'FAIL'} (${report.scope})`,
        `Assets: ${report.assets}`,
        `Counts: ${report.counts.skills} skills, ${report.counts.agents} agents, ${report.counts.specs} specs, ${report.counts.templates} templates, ${report.counts.rubricMetrics} rubric metrics`,
    ];
    for (const issue of report.issues)
        lines.push(`- [${issue.code}] ${issue.path}: ${issue.message}`);
    return lines.join('\n') + '\n';
}
//# sourceMappingURL=validate.js.map