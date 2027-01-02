/**
 * DSH Game Studio native hooks.
 *
 * The registration is project-scoped: every listener first resolves the
 * calling agent's effective working directory and checks for a valid
 * `<project>/.dsh/game-studio.json` marker. Uninitialized workspaces are never
 * modified, and optional host services are used only when present.
 */
import { STUDIO_LAUNCHER, STUDIO_MARKER } from '../paths.js';
import { formatRuleAdvisory, matchStudioRules } from './rules.js';
import { findGitSafetyViolation, findShellAdvisoryMessages } from './shell.js';
import { checkReadGuard } from './read-guard.js';
import { checkAssetPath, formatAssetAdvisory, formatWriteAdvisory, isSubagentCaller, skillChangeAdvisory, snapshotMutationTargets, writeGuardAdvisories, } from './write-guard.js';
import { registryGuardAdvisories } from './registry-guard.js';
import { analyzeCommitCommand, formatCommitWarnings } from './commit-guard.js';
import { buildOrientation } from './orientation.js';
import { updateNotice } from './updates.js';
import { appendCompactionLog, archiveSessionState } from './session-state.js';
import { guardAuditDigest, recordGuardDecision } from './guard-audit.js';
import { changedRelativePaths, commandFromExec, FILE_MUTATION_TOOLS, protectedRuntimeTargets, sensitiveTargetDenial, SHELL_TOOLS, SENSITIVE_READ_TOOLS, workdirFromExec, } from './targets.js';
import { agentId, appendAgentAudit, asRecord, resolveService, sessionFromPayload, workspaceForAgent, workspaceForSession, } from './workspace.js';
export { clearHookRuleCache, compileRuleGlob, compileRuleGlobDetailed, expandBraces, formatRuleAdvisory, matchStudioRules, matchesRuleGlob, parseRuleDocument, RULE_ADVISORY_TAG, RULE_BRACE_EXPANSION_LIMIT, } from './rules.js';
export { findGitSafetyViolation, findGitCommandInvocations, findShellAdvisoryMessages } from './shell.js';
export { STUDIO_MARKER_RELATIVE, STUDIO_RULES_RELATIVE } from './workspace.js';
export { checkReadGuard, isWatchedDesignPath, markdownHeadings, readGuardSettings, READ_GUARD_DEFAULT_KB, READ_GUARD_MAX_HEADINGS } from './read-guard.js';
export { checkAssetPath, formatAssetAdvisory, formatWriteAdvisory, isSubagentCaller, skillChangeAdvisory, snapshotMutationTargets, writeGuardAdvisories, yamlLeaves, } from './write-guard.js';
export { registryGuardAdvisories } from './registry-guard.js';
export { analyzeCommitCommand, formatCommitWarnings } from './commit-guard.js';
export { buildOrientation } from './orientation.js';
export { appendCompactionLog, archiveSessionState } from './session-state.js';
export { isNewerVersion, readUpdateCache, refreshUpdateCache, resetUpdateRefreshState, updateNotice, updatesEnabled, UPDATE_REPOSITORY } from './updates.js';
export { cachedStudioConfig, clearHookConfigCache, preferenceSources } from './config-cache.js';
export { GUARD_AUDIT_ENV, GUARD_AUDIT_MAX_BYTES, GUARD_AUDIT_RELATIVE, formatGuardAuditSummary, guardAuditDigest, guardAuditSettings, recordGuardDecision, summarizeGuardAudit } from './guard-audit.js';
/** Machine-readable description of every native hook this module installs. */
export const STUDIO_HOOK_CAPABILITIES = [
    {
        id: 'rule-advisories',
        kind: 'tool-result-enrichment',
        events: ['tools/post-execute'],
        tools: FILE_MUTATION_TOOLS,
        scope: 'initialized-project',
        summary: 'After a successful write, edit, apply_patch, or mutating str_replace_editor call, attaches the text of matching .dsh/rules/*.md path-scoped rules to the model-visible tool result.',
    },
    {
        id: 'read-guard',
        kind: 'pre-action-guard',
        events: ['tools/pre-execute'],
        tools: ['read'],
        scope: 'initialized-project',
        summary: 'Refuses a whole-file read of a design/, docs/architecture/ or production/session-state/ document over features.read_guard_kb (default 40 KB) and returns its heading index. Ranged reads always pass; features.read_guard can turn it off.',
    },
    {
        id: 'git-safety',
        kind: 'pre-action-guard',
        events: ['tools/pre-execute'],
        tools: SHELL_TOOLS,
        scope: 'initialized-project',
        summary: 'Denies git commit --no-verify/-n, force pushes, git reset --hard, forced git clean, recursive forced rm/Remove-Item, sudo, world-writable chmod 777, and mirrors upstream path protections for secrets and binary Unreal assets.',
    },
    {
        id: 'sensitive-path-guard',
        kind: 'pre-action-guard',
        events: ['tools/pre-execute'],
        tools: ['read', ...FILE_MUTATION_TOOLS, 'grep', 'search'],
        scope: 'initialized-project',
        summary: 'Denies reading, viewing, searching or modifying .env* secret files (including case variants and symlink aliases; .env.example and .env.sample are allowed) and denies text-tool edits of .uasset/.umap binary assets.',
    },
    {
        id: 'generated-runtime-guard',
        kind: 'pre-action-guard',
        events: ['tools/pre-execute'],
        tools: FILE_MUTATION_TOOLS,
        scope: 'initialized-project',
        summary: 'Denies file-tool mutations of the generated .dsh/runtime tree, .dsh/scripts/game-studio.mjs launcher, and .dsh/game-studio.json marker.',
    },
    {
        id: 'commit-validation',
        kind: 'pre-action-guard',
        events: ['tools/pre-execute', 'tools/post-execute'],
        tools: SHELL_TOOLS,
        scope: 'initialized-project',
        summary: 'Blocks git commits whose staged data JSON is invalid; appends workflow-tier design section, hardcoded gameplay value, TODO-owner and unresolved code-root observations.',
    },
    {
        id: 'write-guard',
        kind: 'tool-result-enrichment',
        events: ['tools/pre-execute', 'tools/post-execute'],
        tools: FILE_MUTATION_TOOLS,
        scope: 'initialized-project',
        summary: 'Warns after writes that overwrite never-overwrite files, set invalid or locked config values, omit prototype headers or cross the prototype boundary, touch strings under an ACTIVE freeze, or let a subagent write outside its exception.',
    },
    {
        id: 'registry-guard',
        kind: 'tool-result-enrichment',
        events: ['tools/pre-execute', 'tools/post-execute'],
        tools: FILE_MUTATION_TOOLS,
        scope: 'initialized-project',
        summary: 'Warns when a write removes entries, changes statuses to unsupported values, or breaks layout in the entity or TR-ID registry.',
    },
    {
        id: 'asset-validation',
        kind: 'tool-result-enrichment',
        events: ['tools/post-execute'],
        tools: FILE_MUTATION_TOOLS,
        scope: 'initialized-project',
        summary: 'After a write under assets/, Assets/ or Content/, reports invalid data JSON as a corrective advisory and warns on Godot asset filenames that are not lowercase with underscores.',
    },
    {
        id: 'skill-change-advisories',
        kind: 'tool-result-enrichment',
        events: ['tools/post-execute'],
        tools: FILE_MUTATION_TOOLS,
        scope: 'initialized-project',
        summary: 'After a change under .dsh/skills/<name>/, tells the model to run /skill-test static <name>.',
    },
    {
        id: 'shell-advisories',
        kind: 'tool-result-enrichment',
        events: ['tools/post-execute'],
        tools: SHELL_TOOLS,
        scope: 'initialized-project',
        summary: 'Appends reminders for pushes to main, master or release/* branches and for git tag, git merge, gh release, butler push and steamcmd +run_app_build actions.',
    },
    {
        id: 'studio-context',
        kind: 'prompt-context',
        events: ['systemPrompt.context'],
        scope: 'initialized-project',
        summary: 'Contributes a short workspace guide plus bounded session orientation (git, config, stage, sprint, checkpoint, gaps) only for initialized sessions; optional cached update notice.',
    },
    {
        id: 'agent-audit-log',
        kind: 'lifecycle-log',
        events: ['agent/created', 'agent/disposed'],
        scope: 'initialized-project',
        summary: 'Best-effort appends concise agent lifecycle records to production/session-logs/agent-audit.log for initialized project workspaces only.',
    },
    {
        id: 'session-checkpoint-archive',
        kind: 'lifecycle-log',
        events: ['agent/created', 'agent/turn-stopping'],
        scope: 'initialized-project',
        summary: 'Logs a compaction marker when a session resumes from compaction and archives changed session-state checkpoints and git activity at root-agent turn end, honoring features.session_state. Never deletes active.md.',
    },
    {
        id: 'guard-decision-audit',
        kind: 'lifecycle-log',
        events: ['tools/pre-execute', 'tools/post-execute'],
        tools: ['read', ...FILE_MUTATION_TOOLS, ...SHELL_TOOLS, 'grep', 'search'],
        scope: 'initialized-project',
        summary: 'When features.guard_audit is on, appends opt-in JSON Lines guard decisions with stable codes and command digests to production/session-logs/guard-audit.jsonl, bounded and rotated; disabled by default.',
    },
];
const PROMPT_CONTEXT_NAME = 'game-studio-workspace';
function errorSummary(error) {
    return error instanceof Error ? error.message : String(error);
}
function deny(reason, name, code) {
    return { kind: 'deny', reason, info: { name, code } };
}
function protectedRuntimeReason(targets) {
    const list = targets.map(target => `\`${target}\``).join(', ');
    const noun = targets.length === 1 ? 'file' : 'files';
    return `DSH Game Studio safety guard: refusing to modify generated runtime ${noun} ${list} with file tools. These files are managed by DSH Game Studio and regenerated by \`init --refresh\`. Run \`node ${STUDIO_LAUNCHER} init --target . --refresh\` from the project root instead.`;
}
function violationCode(kind) {
    switch (kind) {
        case 'commit-no-verify':
            return 'STUDIO_GIT_COMMIT_NO_VERIFY';
        case 'force-push-protected':
        case 'force-push':
            return 'STUDIO_GIT_FORCE_PUSH';
        case 'destructive-git':
            return 'STUDIO_DESTRUCTIVE_GIT';
        case 'recursive-delete':
            return 'STUDIO_RECURSIVE_DELETE';
        case 'privilege-escalation':
            return 'STUDIO_PRIVILEGE_ESCALATION';
        case 'unsafe-permissions':
            return 'STUDIO_UNSAFE_PERMISSIONS';
    }
}
function executionKey(exec) {
    const record = asRecord(exec);
    const token = record?.token;
    if (typeof token === 'symbol' || (typeof token === 'object' && token !== null))
        return token;
    const callId = record?.callId;
    if (typeof callId === 'string' && callId.length > 0)
        return `call:${callId}`;
    return exec;
}
function orientationLines(workspace, options) {
    if (options.orientation === false)
        return [];
    const lines = buildOrientation(workspace);
    if (options.updatesCheck === true && options.currentVersion !== undefined) {
        const notice = updateNotice(workspace.root, {
            currentVersion: options.currentVersion,
            allowNetwork: options.allowNetworkUpdates !== false,
        });
        if (notice.length > 0)
            lines.push(notice);
    }
    return lines;
}
function contextText(workspace, options) {
    const lines = [
        '<game-studio-workspace>',
        `This workspace is initialized for DSH Game Studio (\`${STUDIO_MARKER}\`).`,
        '- Follow project rules in `.dsh/rules/*.md`; matching path-scoped rules are attached after file edits.',
        `- Studio skills live in \`.dsh/skills/<name>/SKILL.md\`; guides are in \`.dsh/docs/\`; run studio helpers through \`node ${STUDIO_LAUNCHER}\`.`,
        '- For any game-development request, use the `router` skill when choosing among engine, discipline, genre and workflow skills.',
        `- Verify browser games with \`node ${STUDIO_LAUNCHER} game check <dir>\`; write/verify provenance with \`game provenance <dir> --write\`.`,
        '- Studio guards protect generated `.dsh/runtime/` files, refuse unsafe shell actions, and warn on write, registry, asset and commit findings.',
        `- Project root: ${workspace.root}`,
    ];
    const orientation = orientationLines(workspace, options);
    if (orientation.length > 0) {
        lines.push('Session orientation:', ...orientation.map((line) => `  ${line}`));
    }
    lines.push('</game-studio-workspace>');
    return lines.join('\n');
}
function renderStudioContext(host, assembly, options) {
    try {
        if (assembly === undefined || assembly.session === undefined || assembly.session === null)
            return '';
        const agent = asRecord(assembly.agent);
        const workspace = workspaceForSession(host, assembly.session, agent);
        return workspace === undefined ? '' : contextText(workspace, options);
    }
    catch {
        return '';
    }
}
/**
 * Register native studio hooks on a DSH host context.
 *
 * @param ctx host context exposing `on` and optional working-directory,
 *   system-prompt, and logger services.
 * @param options feature switches, logger override, and test clock.
 * @returns an idempotent disposer that removes every listener and contribution.
 */
export function registerStudioHooks(ctx, options = {}) {
    const disposers = [];
    let disposed = false;
    const logger = options.logger ?? ctx.logger;
    const pendingSnapshots = new Map();
    const pendingCommitWarnings = new Map();
    const warn = (message) => {
        try {
            logger?.warn?.(`dsh-game-studio hooks: ${message}`);
        }
        catch {
            // Diagnostics are best-effort and must not affect the guarded operation.
        }
    };
    const audit = (workspace, event) => {
        try {
            recordGuardDecision(workspace, event, { now: options.now?.() ?? new Date() });
        }
        catch {
            // Audit is best effort and never changes a guard decision.
        }
    };
    const track = (disposer) => {
        if (typeof disposer === 'function')
            disposers.push(disposer);
    };
    const on = (event, listener) => {
        try {
            track(ctx.on(event, listener));
        }
        catch (error) {
            warn(`could not register ${event}: ${errorSummary(error)}`);
        }
    };
    const registerContext = () => {
        if (options.studioContext === false)
            return;
        const prompt = resolveService(ctx, undefined, 'systemPrompt');
        if (prompt === undefined || typeof prompt.context !== 'function')
            return;
        try {
            let order = 101;
            if (typeof prompt.getContextOrder === 'function') {
                try {
                    const base = prompt.getContextOrder('WORKING_DIRECTORY');
                    if (Number.isFinite(base))
                        order = base + 1;
                }
                catch {
                    // Keep the fallback position when the host cannot resolve its order table.
                }
            }
            const dispose = prompt.context({
                name: PROMPT_CONTEXT_NAME,
                order,
                interpolate: false,
                text: (assembly) => renderStudioContext(ctx, assembly, options),
            });
            track(dispose);
        }
        catch (error) {
            warn(`could not register studio context: ${errorSummary(error)}`);
        }
    };
    const advisoriesEnabled = options.ruleAdvisories !== false
        || options.writeGuard !== false
        || options.registryGuard !== false
        || options.assetValidation !== false
        || options.skillChangeAdvisories !== false
        || options.shellAdvisories !== false
        || options.commitValidation !== false;
    if (advisoriesEnabled) {
        const postExecute = async (execRaw, resultRaw, next) => {
            const key = executionKey(execRaw);
            let downstream;
            try {
                downstream = await next();
            }
            catch (error) {
                // A downstream failure means this result will never be observed here.
                pendingSnapshots.delete(key);
                pendingCommitWarnings.delete(key);
                throw error;
            }
            // Consume pending state exactly once, whatever the result or decision.
            const snapshots = pendingSnapshots.get(key) ?? [];
            const commitWarnings = pendingCommitWarnings.get(key);
            pendingSnapshots.delete(key);
            pendingCommitWarnings.delete(key);
            try {
                if (downstream.kind !== 'accept')
                    return downstream;
                if (Object.hasOwn(downstream, 'value'))
                    return downstream;
                const exec = asRecord(execRaw);
                if (exec === undefined || typeof exec.name !== 'string')
                    return downstream;
                const toolName = exec.name.toLowerCase();
                const result = asRecord(resultRaw);
                if (result === undefined || result.isError === true)
                    return downstream;
                const agent = asRecord(exec.agent);
                const workspace = workspaceForAgent(ctx, agent);
                if (workspace === undefined)
                    return downstream;
                const textBlocks = [];
                let ruleText = '';
                if (FILE_MUTATION_TOOLS.includes(toolName)) {
                    const relativePaths = changedRelativePaths(workspace, { name: toolName, arguments: exec.arguments }, result);
                    if (options.writeGuard !== false && snapshots.length > 0) {
                        const warnings = writeGuardAdvisories(workspace, { name: toolName, arguments: exec.arguments, ...(agent === undefined ? {} : { agent }) }, snapshots);
                        if (warnings.length > 0) {
                            textBlocks.push(formatWriteAdvisory(snapshots.map((snapshot) => snapshot.relative), warnings));
                            audit(workspace, { tool: toolName, decision: 'warn', code: 'STUDIO_WRITE_WARNING', summary: `${warnings.length} write advisory warning(s)` });
                        }
                    }
                    if (options.registryGuard !== false && snapshots.length > 0) {
                        textBlocks.push(...registryGuardAdvisories(snapshots));
                    }
                    if (options.assetValidation !== false && relativePaths.length > 0) {
                        const warnings = [];
                        const errors = [];
                        for (const relativePath of relativePaths) {
                            const finding = checkAssetPath(workspace, relativePath);
                            warnings.push(...finding.warnings);
                            errors.push(...finding.errors);
                        }
                        const formatted = formatAssetAdvisory([...new Set(warnings)], [...new Set(errors)]);
                        if (formatted.length > 0)
                            textBlocks.push(formatted);
                    }
                    if (options.skillChangeAdvisories !== false && relativePaths.length > 0) {
                        const reminders = [...new Set(relativePaths.map(skillChangeAdvisory).filter((line) => line.length > 0))];
                        if (reminders.length > 0)
                            textBlocks.push(reminders.join('\n'));
                    }
                    if (options.ruleAdvisories !== false && relativePaths.length > 0) {
                        const matches = matchStudioRules(workspace, relativePaths);
                        if (matches.length > 0)
                            ruleText = formatRuleAdvisory(matches);
                    }
                }
                if (SHELL_TOOLS.includes(toolName)) {
                    const command = commandFromExec({ arguments: exec.arguments });
                    if (command !== undefined && options.shellAdvisories !== false && /git|gh|butler|steamcmd/iu.test(command)) {
                        const workdir = workdirFromExec({ arguments: exec.arguments });
                        const messages = findShellAdvisoryMessages(command, toolName === 'pwsh' ? 'pwsh' : 'bash', {
                            workspaceRoot: workspace.realRoot,
                            ...(workdir === undefined ? {} : { workdir }),
                        });
                        if (messages.length > 0) {
                            textBlocks.push(messages.join('\n'));
                            audit(workspace, { tool: toolName, decision: 'warn', code: 'STUDIO_SHELL_ADVISORY', summary: `${messages.length} shell advisory reminder(s)` });
                        }
                    }
                    if (commitWarnings !== undefined && commitWarnings.length > 0) {
                        textBlocks.push(formatCommitWarnings(commitWarnings));
                        audit(workspace, { tool: toolName, decision: 'warn', code: 'STUDIO_COMMIT_WARNING', summary: `${commitWarnings.length} commit validation warning(s)` });
                    }
                }
                if (ruleText.length > 0)
                    textBlocks.push(ruleText);
                if (textBlocks.length === 0)
                    return downstream;
                const baseContent = downstream.content ?? result.content ?? [];
                return {
                    ...downstream,
                    content: [...baseContent, ...textBlocks.map((text) => ({ type: 'text', text }))],
                };
            }
            catch (error) {
                warn(`post-execute advisory skipped: ${errorSummary(error)}`);
                return downstream;
            }
        };
        on('tools/post-execute', postExecute);
    }
    const preEnabled = options.generatedFileGuard !== false
        || options.gitSafety !== false
        || options.readGuard !== false
        || options.sensitivePaths !== false
        || options.commitValidation !== false
        || options.writeGuard !== false
        || options.registryGuard !== false
        || options.assetValidation !== false
        || options.skillChangeAdvisories !== false;
    if (preEnabled) {
        const preExecute = async (execRaw, next) => {
            const downstream = next;
            const key = executionKey(execRaw);
            let stored = false;
            let allowAudit;
            pendingSnapshots.delete(key);
            pendingCommitWarnings.delete(key);
            try {
                const exec = asRecord(execRaw);
                if (exec !== undefined && typeof exec.name === 'string') {
                    const toolName = exec.name.toLowerCase();
                    const isFileMutation = FILE_MUTATION_TOOLS.includes(toolName);
                    const isShell = SHELL_TOOLS.includes(toolName);
                    const isSensitiveRead = SENSITIVE_READ_TOOLS.includes(toolName);
                    if (isFileMutation || isShell || isSensitiveRead) {
                        const agent = asRecord(exec.agent);
                        const workspace = workspaceForAgent(ctx, agent);
                        if (workspace !== undefined) {
                            if (isShell || isSensitiveRead)
                                allowAudit = { workspace, tool: toolName };
                            if (isFileMutation && options.generatedFileGuard !== false) {
                                const targets = protectedRuntimeTargets(workspace, { name: toolName, arguments: exec.arguments });
                                if (targets.length > 0) {
                                    audit(workspace, { tool: toolName, decision: 'deny', code: 'STUDIO_PROTECTED_RUNTIME', summary: 'generated runtime target denied' });
                                    return deny(protectedRuntimeReason(targets), 'StudioGuardError', 'STUDIO_PROTECTED_RUNTIME');
                                }
                            }
                            if (options.sensitivePaths !== false) {
                                const sensitive = sensitiveTargetDenial(workspace, toolName, exec.arguments);
                                if (sensitive !== undefined) {
                                    audit(workspace, { tool: toolName, decision: 'deny', code: sensitive.code, summary: 'sensitive target denied' });
                                    return deny(sensitive.reason, 'StudioGuardError', sensitive.code);
                                }
                            }
                            if (toolName === 'read' && options.readGuard !== false) {
                                const refusal = checkReadGuard(workspace, exec.arguments);
                                if (refusal !== undefined) {
                                    audit(workspace, { tool: toolName, decision: 'deny', code: 'STUDIO_READ_GUARD', summary: 'design read guard refused whole-file read' });
                                    return deny(refusal.reason, 'StudioGuardError', 'STUDIO_READ_GUARD');
                                }
                            }
                            const wantsSnapshots = options.writeGuard !== false || options.registryGuard !== false || options.assetValidation !== false || options.skillChangeAdvisories !== false;
                            if (isFileMutation && wantsSnapshots) {
                                pendingSnapshots.set(key, snapshotMutationTargets(workspace, { name: toolName, arguments: exec.arguments }));
                                stored = true;
                            }
                            if (isShell) {
                                const command = commandFromExec({ arguments: exec.arguments });
                                const workdir = workdirFromExec({ arguments: exec.arguments });
                                if (command !== undefined) {
                                    allowAudit = { workspace, tool: toolName, command };
                                    if (options.gitSafety !== false) {
                                        const flavor = toolName === 'pwsh' ? 'pwsh' : 'bash';
                                        const violation = findGitSafetyViolation(command, flavor, {
                                            workspaceRoot: workspace.realRoot,
                                            ...(workdir === undefined ? {} : { workdir }),
                                        });
                                        if (violation !== undefined) {
                                            audit(workspace, {
                                                tool: toolName,
                                                decision: 'deny',
                                                code: violationCode(violation.kind),
                                                summary: violation.summary,
                                                commandDigest: guardAuditDigest(command),
                                                commandLength: command.length,
                                            });
                                            return deny(violation.reason, 'StudioGuardError', violationCode(violation.kind));
                                        }
                                    }
                                    if (options.commitValidation !== false) {
                                        const analysis = analyzeCommitCommand(workspace, command, toolName === 'pwsh' ? 'pwsh' : 'bash', workdir);
                                        if (analysis.blocking !== undefined) {
                                            audit(workspace, {
                                                tool: toolName,
                                                decision: 'deny',
                                                code: 'STUDIO_INVALID_STAGED_JSON',
                                                summary: 'commit validation blocked invalid staged JSON',
                                                commandDigest: guardAuditDigest(command),
                                                commandLength: command.length,
                                            });
                                            return deny(`DSH Game Studio commit validation blocked the commit:\n${analysis.blocking}\nFix the staged JSON and commit again.`, 'StudioGuardError', 'STUDIO_INVALID_STAGED_JSON');
                                        }
                                        if (analysis.warnings.length > 0) {
                                            pendingCommitWarnings.set(key, analysis.warnings);
                                            stored = true;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            catch (error) {
                warn(`pre-execute guard skipped: ${errorSummary(error)}`);
            }
            let decision;
            try {
                decision = await downstream();
            }
            catch (error) {
                if (stored) {
                    pendingSnapshots.delete(key);
                    pendingCommitWarnings.delete(key);
                }
                throw error;
            }
            if (decision.kind !== 'allow' && stored) {
                pendingSnapshots.delete(key);
                pendingCommitWarnings.delete(key);
            }
            if (decision.kind === 'allow' && allowAudit !== undefined) {
                const command = allowAudit.command;
                audit(allowAudit.workspace, {
                    tool: allowAudit.tool,
                    decision: 'allow',
                    code: 'STUDIO_GUARD_ALLOW',
                    summary: command === undefined ? 'guarded read allowed' : 'shell command allowed by guard',
                    ...(command === undefined ? {} : { commandDigest: guardAuditDigest(command), commandLength: command.length }),
                });
            }
            return decision;
        };
        on('tools/pre-execute', preExecute);
    }
    registerContext();
    if (options.agentAuditLog !== false) {
        const audit = (payload, detail) => {
            try {
                const { agent, source } = sessionFromPayload(payload);
                if (agent === undefined)
                    return undefined;
                const workspace = workspaceForAgent(ctx, agent);
                if (workspace === undefined)
                    return undefined;
                const date = options.now?.() ?? new Date();
                appendAgentAudit(workspace, date, agentId(agent), detail(source));
            }
            catch (error) {
                warn(`agent audit log skipped: ${errorSummary(error)}`);
            }
            return undefined;
        };
        on('agent/created', (payload) => {
            try {
                const { agent, source } = sessionFromPayload(payload);
                if (agent !== undefined && source === 'compact' && !isSubagentCaller(agent)) {
                    const workspace = workspaceForAgent(ctx, agent);
                    if (workspace !== undefined)
                        appendCompactionLog(workspace, options.now?.() ?? new Date());
                }
            }
            catch (error) {
                warn(`compaction log skipped: ${errorSummary(error)}`);
            }
            return audit(payload, source => (source === undefined ? 'Agent created' : `Agent created (${source})`));
        });
        on('agent/disposed', (payload) => audit(payload, () => 'Agent disposed'));
    }
    if (options.sessionStop !== false) {
        on('agent/turn-stopping', (payload) => {
            try {
                const agent = asRecord(asRecord(payload)?.agent);
                if (agent === undefined || isSubagentCaller(agent))
                    return undefined;
                const workspace = workspaceForAgent(ctx, agent);
                if (workspace !== undefined)
                    archiveSessionState(workspace, options.now?.() ?? new Date());
            }
            catch (error) {
                warn(`session checkpoint archive skipped: ${errorSummary(error)}`);
            }
            return undefined;
        });
    }
    return () => {
        if (disposed)
            return;
        disposed = true;
        pendingSnapshots.clear();
        pendingCommitWarnings.clear();
        for (const dispose of disposers.splice(0).reverse()) {
            try {
                dispose();
            }
            catch (error) {
                warn(`disposal failed: ${errorSummary(error)}`);
            }
        }
    };
}
//# sourceMappingURL=index.js.map