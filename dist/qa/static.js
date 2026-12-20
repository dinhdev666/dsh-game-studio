/** Deterministic DSH-native structural review for skills and role cards. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadQaCatalog } from './assets.js';
import { frontmatterValue, listAgentNames, listSkillDirectoryNames, parseFrontmatter, readAgentTarget, readSkillTarget } from './targets.js';
const ALLOWED_SKILL_KEYS = new Set(['name', 'description', 'whenToUse', 'user-invocable', 'disable-model-invocation', 'metadata']);
const UPSTREAM_ONLY_KEYS = new Set(['argument-hint', 'allowed-tools', 'model', 'context', 'license', 'compatibility']);
const VERDICT_WORDS = [
    'PASS', 'FAIL', 'WARNINGS', 'PARTIAL', 'CONCERNS', 'APPROVED', 'REJECT', 'BLOCKED', 'COMPLETE', 'READY', 'NOT READY',
    'COMPLIANT', 'NON-COMPLIANT', 'PROCEED', 'PIVOT', 'KILL', 'GO', 'NO-GO', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOT ASSESSED',
];
function stripFences(text) {
    let fenced = false;
    return text.split('\n').map((line) => {
        if (/^\s*(```|~~~)/u.test(line)) {
            fenced = !fenced;
            return '';
        }
        return fenced ? '' : line;
    }).join('\n');
}
function headings(text) {
    const result = [];
    let fenced = false;
    for (const [index, line] of text.split('\n').entries()) {
        if (/^\s*(```|~~~)/u.test(line)) {
            fenced = !fenced;
            continue;
        }
        if (fenced)
            continue;
        const match = /^(#{2,3})\s+(.+?)\s*$/u.exec(line);
        if (match?.[1] !== undefined && match[2] !== undefined)
            result.push({ level: match[1].length, text: match[2], line: index + 1 });
    }
    return result;
}
function check(id, label, status, detail) {
    return { id, label, status, detail };
}
function resultVerdict(checks) {
    if (checks.some((item) => item.status === 'NOT ASSESSED'))
        return 'NOT ASSESSED';
    if (checks.some((item) => item.status === 'FAIL'))
        return 'NON-COMPLIANT';
    if (checks.some((item) => item.status === 'WARN'))
        return 'WARNINGS';
    return 'COMPLIANT';
}
function firstMatch(text, pattern) {
    const match = pattern.exec(text);
    return match?.[0];
}
const RUNTIME_RULES = [
    { rule: 'upstream .claude path', pattern: /\.claude\//gu },
    { rule: 'CLAUDE.md instruction filename', pattern: /\bCLAUDE\.md\b/gu },
    { rule: 'upstream environment variable', pattern: /\$\{?CLAUDE_[A-Z_]+\}?/gu },
    { rule: 'legacy argument placeholder', pattern: /\$ARGUMENTS\b/gu },
    { rule: 'upstream subagent selector', pattern: /\bsubagent_type\s*:/gu },
    { rule: 'removed yaml-helper', pattern: /yaml-helper/gu },
    { rule: 'unsupported hooks path', pattern: /\.dsh\/hooks\b/gu },
    { rule: 'Claude-only tool token', pattern: /\b(?:AskUserQuestion|TodoWrite|WebSearch|WebFetch|TaskCreate|TaskGet|TaskUpdate|TaskList)\b/gu },
    { rule: 'upstream capitalized tool name', pattern: /`(?:Read|Write|Edit|Glob|Grep|Bash|PowerShell|Skill|Agent)`/gu },
    { rule: 'Agent tool instruction', pattern: /\bAgent (?:tool|calls?)\b/gu },
    { rule: 'upstream frontmatter key in body', pattern: /^(?:allowed-tools|argument-hint|model|context)\s*:/gmu },
];
function runtimeFindings(text, includePreExec) {
    const findings = [];
    const visible = stripFences(text);
    if (includePreExec) {
        for (const [index, line] of visible.split('\n').entries()) {
            if (/^!`/u.test(line))
                findings.push({ rule: 'pre-executed shell line', line: index + 1 });
        }
    }
    for (const { rule, pattern } of RUNTIME_RULES) {
        pattern.lastIndex = 0;
        const visibleMatch = pattern.exec(visible);
        pattern.lastIndex = 0;
        const rawMatch = pattern.exec(text);
        const match = visibleMatch ?? rawMatch;
        if (match === null)
            continue;
        const before = (match.index === undefined ? text : visibleMatch === null ? text : visible).slice(0, rawMatch === null ? 0 : match.index);
        findings.push({ rule, line: before.split('\n').length });
    }
    return findings;
}
function describeFindings(findings) {
    return findings.slice(0, 4).map((item) => `${item.rule} at line ${item.line}`).join('; ') + (findings.length > 4 ? `; +${findings.length - 4} more` : '');
}
function declaresFileWrites(body) {
    return firstMatch(stripFences(body), /`(?:write|edit|apply_patch)` tool\b|\b(?:use|using|call|invoke) (?:the )?`?(?:write|edit|apply_patch)`?\b|\b(?:write|edit|create|update|save|append to|delete) (?:the )?(?:file|artifact|document|changeset|changes|content|draft|result|report|section|skill|role card)\b/iu);
}
function approvalLanguage(text) {
    return firstMatch(text, /may i (?:write|update|create|edit|save|restore|delete|append|proceed)|(?:\bask[^\n.]{0,60}\bbefore\b)|(?:\bbefore (?:writing|editing|creating|updating|any file|requesting approval)\b)|\bwrite only (?:after|on)[^\n.]{0,30}(?:approval|explicit yes)|\bwrite approvals?\b|\bexplicit (?:user )?(?:approval|confirmation)\b|\buser (?:approval|confirmation)\b|\balways confirm before\b|\bnever write[^\n.]{0,50}without asking\b|\bask first\b|\bwith (?:the )?user(?:'s)? (?:approval|confirmation)\b|\bask_user_question\b[\s\S]{0,300}\b(?:save|write|update|create)\b/iu);
}
function nextStepLanguage(text) {
    return firstMatch(text, /\bnext[- ]steps?\b|\brecommended next\b|\bfollow[- ]?up\b|\bafter (?:this|completion)\b|\bexplicit stop\b|\bstop here\b|\bend your turn\b/iu);
}
function checkSkill(skillsDir, name) {
    let target;
    try {
        target = readSkillTarget(skillsDir, name);
    }
    catch (error) {
        return {
            kind: 'skill', name, path: name, verdict: 'NOT ASSESSED',
            checks: [check('read', 'Readable skill', 'NOT ASSESSED', error instanceof Error ? error.message : String(error))],
        };
    }
    if (target === undefined) {
        return {
            kind: 'skill', name, path: resolve(skillsDir, name, 'SKILL.md'), verdict: 'NOT ASSESSED',
            checks: [check('read', 'Readable skill', 'NOT ASSESSED', 'SKILL.md is missing or unreadable')],
        };
    }
    let raw;
    try {
        raw = readFileSync(target.skillPath, 'utf8');
    }
    catch (error) {
        return {
            kind: 'skill', name, path: target.skillPath, verdict: 'NOT ASSESSED',
            checks: [check('read', 'Readable skill', 'NOT ASSESSED', error instanceof Error ? error.message : String(error))],
        };
    }
    const fm = parseFrontmatter(raw);
    const checks = [];
    // 1. DSH frontmatter schema.
    if (!fm.present)
        checks.push(check('frontmatter', 'Frontmatter', 'FAIL', 'missing YAML frontmatter'));
    else if (!fm.closed)
        checks.push(check('frontmatter', 'Frontmatter', 'FAIL', 'frontmatter is not closed'));
    else {
        const problems = [];
        const missing = ['name', 'description'].filter((key) => (frontmatterValue(fm, key) ?? '').length === 0);
        if (missing.length > 0)
            problems.push(`missing ${missing.join(', ')}`);
        const unknown = [...fm.keys.keys()].filter((key) => !ALLOWED_SKILL_KEYS.has(key));
        if (unknown.length > 0)
            problems.push(`unsupported keys ${unknown.join(', ')}`);
        const upstreamOnly = [...fm.keys.keys()].filter((key) => UPSTREAM_ONLY_KEYS.has(key));
        if (upstreamOnly.length > 0)
            problems.push(`upstream-only keys ${upstreamOnly.join(', ')}`);
        if (fm.invalidLines.length > 0)
            problems.push(`invalid frontmatter line ${fm.invalidLines.join(', ')}`);
        if (fm.duplicateKeys.length > 0)
            problems.push(`duplicate keys ${fm.duplicateKeys.join(', ')}`);
        const fmName = frontmatterValue(fm, 'name');
        if (fmName !== undefined && fmName !== name)
            problems.push(`name ${JSON.stringify(fmName)} does not match folder ${name}`);
        for (const key of ['user-invocable', 'disable-model-invocation']) {
            const value = frontmatterValue(fm, key);
            if (value !== undefined && value !== 'true' && value !== 'false')
                problems.push(`${key} must be true or false`);
        }
        checks.push(check('frontmatter', 'Frontmatter', problems.length === 0 ? 'PASS' : 'FAIL', problems.length === 0 ? 'DSH frontmatter is valid' : problems.join('; ')));
    }
    const body = fm.body;
    // 2. Phase or step structure.
    const hs = headings(raw);
    const h2 = new Set(hs.filter((h) => h.level === 2).map((h) => h.text));
    const phaseLike = new Set(hs.filter((h) => /^(?:Phase|Step|Stage)\s+\d+|^\d+[.)]/iu.test(h.text)).map((h) => h.text));
    const numberedSteps = stripFences(raw).split('\n').filter((line) => /^\d+[.)]\s+\S/u.test(line)).length;
    const structurePass = h2.size >= 2 || phaseLike.size >= 2 || numberedSteps >= 2;
    const structureCount = Math.max(h2.size, phaseLike.size, numberedSteps);
    checks.push(check('structure', 'Structure', structurePass ? 'PASS' : 'FAIL', structurePass ? `${structureCount} phase-like headings, top-level sections, or numbered steps found` : 'fewer than two phase or step headings or numbered steps found'));
    // 3. Outcome or artifact.
    const verdicts = VERDICT_WORDS.filter((word) => new RegExp(`(?:^|[^A-Za-z0-9_-])${word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:[^A-Za-z0-9_-]|$)`, 'u').test(raw));
    const description = frontmatterValue(fm, 'description') ?? '';
    const assessment = firstMatch(description, /\b(?:review|reviews|audit|audits|check|checks|gate|gates|ready|readiness|validate|validates|assess|assesses|evaluate|lint|judge|verdict)\b/iu);
    const artifactOutput = /\b(?:plan|blueprint|document|config|setting|settings|estimate|protocol|brief|template|record|report|checklist|guide|artifacts?)\b/iu.test(description);
    if (verdicts.length > 0)
        checks.push(check('outcome', 'Outcome', 'PASS', `verdict vocabulary: ${verdicts.slice(0, 6).join(', ')}`));
    else if (assessment !== undefined && !artifactOutput)
        checks.push(check('outcome', 'Outcome', 'FAIL', `description promises a judgement (${assessment}) but no outcome vocabulary is stated`));
    else
        checks.push(check('outcome', 'Outcome', 'WARN', 'no verdict vocabulary; confirm the output is an artifact or value rather than a judgement'));
    // 4. Approval before writes.
    const approval = approvalLanguage(raw);
    const writeLanguage = declaresFileWrites(body);
    if (approval !== undefined)
        checks.push(check('approval', 'Write approval', 'PASS', `approval language found (${approval})`));
    else if (writeLanguage !== undefined)
        checks.push(check('approval', 'Write approval', 'FAIL', `file-write instruction (${writeLanguage}) without ask-before-write language`));
    else
        checks.push(check('approval', 'Write approval', 'WARN', 'no ask-before-write language found'));
    // 5. Final handoff.
    const lastH2Index = hs.map((h) => h.level).lastIndexOf(2);
    let lastSection = body;
    if (lastH2Index >= 0) {
        const last = hs[lastH2Index];
        if (last !== undefined)
            lastSection = body.split('\n').slice(Math.max(0, last.line - fm.bodyStartLine)).join('\n');
    }
    const handoff = nextStepLanguage(lastSection) ?? firstMatch(lastSection, /\/(?:[a-z][a-z0-9-]+)\b/gu);
    checks.push(check('handoff', 'Handoff', handoff === undefined ? 'WARN' : 'PASS', handoff === undefined ? 'final section has no next-step, follow-up, or explicit stop' : `final section names ${handoff}`));
    // 6. Runtime fit across SKILL.md and references.
    const extraFiles = target.references.map((file) => ({ ...file, raw: file.content }));
    const skillFindings = runtimeFindings(raw, true);
    const referenceFindings = extraFiles.flatMap((file) => runtimeFindings(file.raw, true).map((item) => ({ ...item, rule: `${file.relativePath}: ${item.rule}` })));
    const allFindings = [...skillFindings, ...referenceFindings];
    checks.push(check('runtime', 'Runtime fit', allFindings.length === 0 ? 'PASS' : 'FAIL', allFindings.length === 0 ? 'no upstream runtime tokens found' : describeFindings(allFindings)));
    // 7. Auxiliary references resolve to files in this skill.
    const named = new Set();
    for (const match of raw.matchAll(/(?:`|\]\()((?:\.\/)?references\/[A-Za-z0-9._/-]+\.md)(?:`|\))/gu))
        if (match[1] !== undefined)
            named.add(match[1].replace(/^\.\//u, ''));
    const skillDir = resolve(skillsDir, name);
    const missingRefs = [...named].filter((rel) => {
        const full = resolve(skillDir, rel);
        return !full.startsWith(skillDir) || !existsSync(full) || !statSync(full).isFile();
    });
    if (missingRefs.length > 0)
        checks.push(check('auxiliary', 'Auxiliary files', 'FAIL', `missing referenced files: ${missingRefs.slice(0, 4).join(', ')}`));
    else
        checks.push(check('auxiliary', 'Auxiliary files', 'PASS', `${target.references.length} auxiliary file(s) readable${named.size > 0 ? `; ${named.size} named reference(s) resolve` : ''}`));
    return { kind: 'skill', name, path: target.skillPath, verdict: resultVerdict(checks), checks };
}
function checkAgent(agentsDir, name) {
    const target = readAgentTarget(agentsDir, name);
    const path = target?.path ?? resolve(agentsDir, `${name}.md`);
    let raw;
    try {
        raw = readFileSync(path, 'utf8');
    }
    catch (error) {
        return { kind: 'agent', name, path, verdict: null, checks: [check('read', 'Readable role card', 'NOT ASSESSED', error instanceof Error ? error.message : String(error))] };
    }
    const fm = parseFrontmatter(raw);
    const checks = [];
    if (!fm.present || !fm.closed)
        checks.push(check('frontmatter', 'Frontmatter', 'FAIL', fm.present ? 'frontmatter is not closed' : 'missing YAML frontmatter'));
    else {
        const problems = [];
        const missing = ['name', 'description'].filter((key) => (frontmatterValue(fm, key) ?? '').length === 0);
        if (missing.length > 0)
            problems.push(`missing ${missing.join(', ')}`);
        const extra = [...fm.keys.keys()].filter((key) => key !== 'name' && key !== 'description');
        if (extra.length > 0)
            problems.push(`role cards carry name/description only; found ${extra.join(', ')}`);
        if (fm.invalidLines.length > 0)
            problems.push(`invalid frontmatter line ${fm.invalidLines.join(', ')}`);
        if (frontmatterValue(fm, 'name') !== name)
            problems.push(`name does not match file ${name}.md`);
        checks.push(check('frontmatter', 'Frontmatter', problems.length === 0 ? 'PASS' : 'FAIL', problems.length === 0 ? 'role-card frontmatter is valid' : problems.join('; ')));
    }
    const body = fm.body;
    const roleWord = firstMatch(body, /\b(?:role|responsib\w*|owns?|domain|boundar\w*|must not|scope)\b/iu);
    checks.push(check('role', 'Role and boundaries', roleWord === undefined ? 'WARN' : 'PASS', roleWord === undefined ? 'no explicit role, responsibility, or boundary language found' : `role guidance found (${roleWord})`));
    const visible = stripFences(body);
    const staleSelector = firstMatch(visible, /\bsubagent_type\s*:|\bAgent tool\b|`Agent`/u);
    checks.push(check('delegation', 'Delegation', staleSelector === undefined ? 'PASS' : 'FAIL', staleSelector === undefined ? 'no upstream subagent selector or Agent-tool instruction found' : `upstream delegation token found (${staleSelector})`));
    const positiveQuestionLines = visible.split('\n').filter((line) => /(?:call|use|invoke) `?ask_user_question`?|(?:^|\s)(?:ask|tell|prompt) (?:the )?user\b|wait(?:ing)? for (?:the )?user(?:'s)? (?:approval|confirmation|answer)/iu.test(line)
        && !/\b(?:not|never|cannot|can't|unavailable|without|instead of)\b/iu.test(line));
    checks.push(check('questions', 'Questions return to caller', positiveQuestionLines.length === 0 ? 'PASS' : 'WARN', positiveQuestionLines.length === 0 ? 'no direct user-question instruction found' : `role card may promise a question tool inside a subagent at line ${visible.split('\n').findIndex((line) => line === positiveQuestionLines[0]) + 1}`));
    const findings = runtimeFindings(raw, false);
    checks.push(check('runtime', 'Runtime fit', findings.length === 0 ? 'PASS' : 'FAIL', findings.length === 0 ? 'no upstream runtime tokens found' : describeFindings(findings)));
    return { kind: 'agent', name, path, verdict: null, checks };
}
function summarize(skills) {
    return {
        compliant: skills.filter((item) => item.verdict === 'COMPLIANT').length,
        warnings: skills.filter((item) => item.verdict === 'WARNINGS').length,
        nonCompliant: skills.filter((item) => item.verdict === 'NON-COMPLIANT').length,
        notAssessed: skills.filter((item) => item.verdict === 'NOT ASSESSED').length,
    };
}
/** Run static checks on one name or all skills and role cards in the selected scope. */
export function runQaStatic(env, target = 'all') {
    const allSkills = listSkillDirectoryNames(env.skillsDir);
    const allAgents = listAgentNames(env.agentsDir);
    let skillNames = [];
    let agentNames = [];
    const normalized = target.startsWith('agent:') ? target.slice('agent:'.length) : target;
    if (target === 'all') {
        let aliases = new Set();
        try {
            aliases = new Set(loadQaCatalog(env.assetsDir).aliases.map((alias) => alias.name));
        }
        catch { /* static still works without a catalog */ }
        skillNames = allSkills.filter((name) => !aliases.has(name));
        agentNames = allAgents;
    }
    else if (target.startsWith('agent:')) {
        agentNames = [normalized];
    }
    else if (allSkills.includes(target)) {
        skillNames = [target];
    }
    else if (allAgents.includes(target)) {
        agentNames = [target];
    }
    else {
        // Missing names become NOT ASSESSED entries so a typo never looks clean.
        skillNames = [target];
    }
    const skills = skillNames.map((name) => checkSkill(env.skillsDir, name));
    const agents = agentNames.map((name) => checkAgent(env.agentsDir, name));
    const checked = skills.filter((item) => item.verdict !== 'NOT ASSESSED').length + agents.filter((item) => !item.checks.some((c) => c.status === 'NOT ASSESSED')).length;
    return {
        mode: 'static', scope: env.scope, root: env.root,
        target: env.skillsDir,
        total: skills.length + agents.length, checked,
        skills, agents, summary: summarize(skills),
    };
}
export function formatStaticReport(report) {
    const lines = [];
    if (report.total === 1 && report.skills.length === 1) {
        const skill = report.skills[0];
        if (skill !== undefined) {
            lines.push(`=== Skill Static Review: /${skill.name} ===`, `Scope: ${report.scope}`, `Path: ${skill.path}`, '');
            for (const item of skill.checks)
                lines.push(`${item.label}: ${item.status} — ${item.detail}`);
            lines.push('', `Verdict: ${skill.verdict}`);
        }
    }
    else if (report.total === 1 && report.agents.length === 1) {
        const agent = report.agents[0];
        if (agent !== undefined) {
            lines.push(`=== Role Card Static Review: ${agent.name} ===`, `Scope: ${report.scope}`, `Path: ${agent.path}`, '');
            for (const item of agent.checks)
                lines.push(`${item.label}: ${item.status} — ${item.detail}`);
            lines.push('', 'Verdict: not scored (role cards are prompts, not configured agents)');
        }
    }
    else {
        const totalSkills = report.skills.length;
        lines.push(`=== Skill Static Review: ${report.checked} of ${report.total} entries checked ===`, `Scope: ${report.scope}`, '');
        lines.push('Skills:');
        for (const skill of report.skills) {
            const issues = skill.checks.filter((item) => item.status === 'FAIL' || item.status === 'WARN' || item.status === 'NOT ASSESSED').map((item) => `${item.label}: ${item.status}`).join('; ');
            lines.push(`  ${skill.name.padEnd(24)} ${skill.verdict.padEnd(15)} ${issues}`);
        }
        lines.push('', `Summary: ${report.summary.compliant} COMPLIANT, ${report.summary.warnings} WARNINGS, ${report.summary.nonCompliant} NON-COMPLIANT, ${report.summary.notAssessed} NOT ASSESSED (${totalSkills} skills in scope)`);
        if (report.agents.length > 0) {
            lines.push('', `Role cards (observational, not scored): ${report.agents.length} read`);
            for (const agent of report.agents) {
                const issues = agent.checks.filter((item) => item.status !== 'PASS').map((item) => `${item.label}: ${item.status}`).join('; ');
                lines.push(`  ${agent.name.padEnd(24)} ${issues.length === 0 ? 'no observations' : issues}`);
            }
        }
    }
    return lines.join('\n') + '\n';
}
//# sourceMappingURL=static.js.map