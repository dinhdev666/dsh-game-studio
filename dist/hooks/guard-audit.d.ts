/**
 * Opt-in structured audit trail for guard decisions.
 *
 * Interface: `features.guard_audit: on` in project.yaml or the
 * `DSH_GAME_STUDIO_GUARD_AUDIT` environment variable (`1/true/on` enables,
 * `0/false/off` disables). The default is off.
 *
 * Events are JSON Lines at production/session-logs/guard-audit.jsonl. Shell
 * commands are represented by a digest and length, never the command text;
 * summaries are fixed guard labels. The current file is bounded and rotated
 * once to `guard-audit.jsonl.1`. Logging failures never affect a tool call.
 */
import type { StudioWorkspace } from './workspace.js';
export declare const GUARD_AUDIT_RELATIVE = "production/session-logs/guard-audit.jsonl";
export declare const GUARD_AUDIT_MAX_BYTES: number;
export declare const GUARD_AUDIT_ENV = "DSH_GAME_STUDIO_GUARD_AUDIT";
export type GuardAuditDecision = 'allow' | 'deny' | 'warn';
export interface GuardAuditSettings {
    readonly enabled: boolean;
    readonly maxBytes: number;
    readonly source: 'environment' | 'project.yaml' | 'default';
}
export interface GuardAuditEvent {
    readonly tool: string;
    readonly decision: GuardAuditDecision;
    readonly code: string;
    readonly summary: string;
    readonly commandDigest?: string;
    readonly commandLength?: number;
}
export interface GuardAuditOptions {
    readonly now?: Date;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly maxBytes?: number;
}
export interface GuardAuditSummaryEntry {
    readonly ts: string;
    readonly tool: string;
    readonly decision: GuardAuditDecision;
    readonly code: string;
    readonly summary: string;
    readonly commandDigest?: string;
    readonly commandLength?: number;
}
export interface GuardAuditSummaryReport {
    readonly root: string;
    readonly path: string;
    readonly exists: boolean;
    readonly total: number;
    readonly valid: number;
    readonly malformed: number;
    readonly byDecision: Readonly<Record<GuardAuditDecision, number>>;
    readonly byCode: Readonly<Record<string, number>>;
    readonly recent: readonly GuardAuditSummaryEntry[];
}
/** Resolve the opt-in audit switch with environment priority over project config. */
export declare function guardAuditSettings(root: string, env?: Readonly<Record<string, string | undefined>>): GuardAuditSettings;
/** Stable, non-reversible command fingerprint for audit correlation. */
export declare function guardAuditDigest(value: string): string;
/**
 * Append one guard decision event when the audit trail is enabled. Every
 * failure is contained so auditing can never block a tool call.
 */
export declare function recordGuardDecision(workspace: StudioWorkspace, event: GuardAuditEvent, options?: GuardAuditOptions): void;
/** Read and summarize guard audit JSON Lines without exposing raw commands. */
export declare function summarizeGuardAudit(rootInput: string, options?: {
    readonly limit?: number;
}): GuardAuditSummaryReport;
export declare function formatGuardAuditSummary(report: GuardAuditSummaryReport): string;
