/**
 * Workspace discovery for hooks.
 *
 * A hook is active only for a working directory whose
 * `.dsh/game-studio.json` marker is valid. No directory is ever created here.
 */
import type { HookAgentLike, HooksHost } from './types.js';
export declare const STUDIO_MARKER_RELATIVE = ".dsh/game-studio.json";
export declare const STUDIO_RULES_RELATIVE = ".dsh/rules";
export declare const STUDIO_AUDIT_RELATIVE = "production/session-logs/agent-audit.log";
export interface StudioWorkspace {
    /** Absolute project root as addressed by the session or tool call. */
    readonly root: string;
    /** Symlink-resolved project root used for containment checks. */
    readonly realRoot: string;
}
export declare function asRecord(value: unknown): Record<string, unknown> | undefined;
export declare function nonEmptyString(value: unknown): string | undefined;
/** Resolve a service directly, from an agent scope, or through Cordis `get`. */
export declare function resolveService<T>(host: HooksHost, agent: HookAgentLike | undefined, name: string): T | undefined;
export declare function canonicalPath(path: string): string;
/**
 * Resolve a target to its real path. Existing targets use `realpath`; missing
 * final components are resolved through their nearest existing ancestor, and
 * dangling symlinks follow their link text.
 */
export declare function canonicalTarget(path: string): string;
/** Relative path inside root using segment boundaries, or undefined when outside. */
export declare function relativeWithin(root: string, candidate: string): string | undefined;
/** True when candidate is root itself or a descendant on a path-segment boundary. */
export declare function isPathWithin(root: string, candidate: string): boolean;
/** True only when the marker is a readable file with the studio identity. */
export declare function isInitializedStudio(root: string): boolean;
/** Build the workspace descriptor for an existing directory, or undefined when not initialized. */
export declare function workspaceAt(directory: string): StudioWorkspace | undefined;
export declare function workspaceForSession(host: HooksHost, session: unknown, agent?: HookAgentLike): StudioWorkspace | undefined;
export declare function workspaceForAgent(host: HooksHost, agent: HookAgentLike | undefined): StudioWorkspace | undefined;
/** Project-relative POSIX path, or undefined when the candidate is outside the workspace. */
export declare function relativeToWorkspace(workspace: StudioWorkspace, candidate: string): string | undefined;
/** Resolve an agent id for audit records. */
export declare function agentId(agent: HookAgentLike | undefined): string;
export declare function sanitizeLogField(value: string): string;
export declare function formatAuditTimestamp(date: Date): string;
/** Best-effort append; callers contain any failure. */
export declare function appendAgentAudit(workspace: StudioWorkspace, date: Date, sessionId: string, event: string): void;
export declare function sessionFromPayload(payload: unknown): {
    agent?: HookAgentLike;
    source?: string;
};
