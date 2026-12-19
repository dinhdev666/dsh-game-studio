/**
 * Workspace discovery for hooks.
 *
 * A hook is active only for a working directory whose
 * `.dsh/game-studio.json` marker is valid. No directory is ever created here.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { STUDIO_ID, STUDIO_MARKER, STUDIO_RULES_RELATIVE as STUDIO_RULES_DIR } from '../paths.js';
export const STUDIO_MARKER_RELATIVE = STUDIO_MARKER;
export const STUDIO_RULES_RELATIVE = STUDIO_RULES_DIR;
export const STUDIO_AUDIT_RELATIVE = 'production/session-logs/agent-audit.log';
export function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
export function nonEmptyString(value) {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
/** Resolve a service directly, from an agent scope, or through Cordis `get`. */
export function resolveService(host, agent, name) {
    const candidates = [];
    if (agent?.ctx !== undefined)
        candidates.push(agent.ctx);
    candidates.push(host);
    for (const candidate of candidates) {
        const record = asRecord(candidate);
        if (record === undefined)
            continue;
        try {
            const direct = record[name];
            if (direct !== undefined && direct !== null)
                return direct;
        }
        catch {
            // A getter may fail while the owning scope is unwinding.
        }
        const get = record.get;
        if (typeof get === 'function') {
            try {
                const value = get.call(candidate, name);
                if (value !== undefined && value !== null)
                    return value;
            }
            catch {
                // Optional service lookup must never break a tool call.
            }
        }
    }
    return undefined;
}
function workingDirectoryService(host, agent) {
    const service = resolveService(host, agent, 'workingDirectory');
    return service !== undefined && typeof service.get === 'function' ? service : undefined;
}
function sessionCwd(session) {
    const record = asRecord(session);
    if (record === undefined)
        return undefined;
    const header = asRecord(record.header);
    return nonEmptyString(header?.cwd) ?? nonEmptyString(record.cwd);
}
function effectiveCwd(host, session, agent) {
    if (session === undefined || session === null)
        return undefined;
    const service = workingDirectoryService(host, agent);
    if (service !== undefined) {
        try {
            const value = service.get(session);
            if (nonEmptyString(value) !== undefined)
                return value;
        }
        catch {
            // Fall back to the durable header only when the service cannot answer.
        }
    }
    return sessionCwd(session);
}
export function canonicalPath(path) {
    const absolute = resolve(path);
    try {
        return realpathSync.native(absolute);
    }
    catch {
        return absolute;
    }
}
/** True only when the marker is a readable file with the studio identity. */
export function isInitializedStudio(root) {
    try {
        const marker = join(root, STUDIO_MARKER_RELATIVE);
        if (!statSync(marker).isFile())
            return false;
        const parsed = asRecord(JSON.parse(readFileSync(marker, 'utf8')));
        return parsed?.name === STUDIO_ID && typeof parsed.version === 'string' && parsed.version.length > 0;
    }
    catch {
        return false;
    }
}
/** Build the workspace descriptor for an existing directory, or undefined when not initialized. */
export function workspaceAt(directory) {
    if (directory.length === 0)
        return undefined;
    const root = resolve(directory);
    if (!existsSync(root))
        return undefined;
    if (!isInitializedStudio(root))
        return undefined;
    return { root, realRoot: canonicalPath(root) };
}
export function workspaceForSession(host, session, agent) {
    const cwd = effectiveCwd(host, session, agent);
    return cwd === undefined ? undefined : workspaceAt(cwd);
}
export function workspaceForAgent(host, agent) {
    if (agent === undefined)
        return undefined;
    return workspaceForSession(host, agent.session, agent);
}
/** Project-relative POSIX path, or undefined when the candidate is outside the workspace. */
export function relativeToWorkspace(workspace, candidate) {
    const absolute = resolve(candidate);
    const pairs = [
        [workspace.realRoot, canonicalPath(absolute)],
        [workspace.root, absolute],
    ];
    for (const [root, path] of pairs) {
        const rel = relative(root, path);
        if (rel === '')
            return '';
        if (!rel.startsWith('..') && !isAbsolute(rel))
            return rel.split('\\').join('/');
    }
    return undefined;
}
/** Resolve an agent id for audit records. */
export function agentId(agent) {
    return nonEmptyString(agent?.id) ?? nonEmptyString(agent?.session?.id) ?? 'unknown';
}
export function sanitizeLogField(value) {
    return value.replace(/[\r\n|]+/g, ' ').trim().slice(0, 200);
}
export function formatAuditTimestamp(date) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${String(date.getFullYear())}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}
/** Best-effort append; callers contain any failure. */
export function appendAgentAudit(workspace, date, sessionId, event) {
    const path = join(workspace.root, STUDIO_AUDIT_RELATIVE);
    mkdirSync(join(workspace.root, 'production', 'session-logs'), { recursive: true });
    const line = `${formatAuditTimestamp(date)} | ${sanitizeLogField(sessionId)} | ${sanitizeLogField(event)}\n`;
    appendFileSync(path, line, 'utf8');
}
export function sessionFromPayload(payload) {
    const record = asRecord(payload);
    const agent = asRecord(record?.agent);
    return {
        ...(agent === undefined ? {} : { agent }),
        ...(nonEmptyString(record?.source) === undefined ? {} : { source: nonEmptyString(record?.source) }),
    };
}
//# sourceMappingURL=workspace.js.map