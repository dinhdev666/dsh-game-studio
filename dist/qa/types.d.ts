/** Shared types for the native DSH Game Studio QA harness. */
export type QaScope = 'workspace' | 'package';
export type QaEntryKind = 'skill' | 'agent';
export type QaCheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'NOT ASSESSED';
export type QaStaticVerdict = 'COMPLIANT' | 'WARNINGS' | 'NON-COMPLIANT' | 'NOT ASSESSED';
export type QaSpecVerdict = 'PASS' | 'PARTIAL' | 'FAIL' | 'NOT ASSESSED';
export type QaCategoryVerdict = 'PASS' | 'WARNINGS' | 'FAIL' | 'NOT ASSESSED';
export interface QaCatalogSkill {
    readonly name: string;
    readonly spec: string;
    readonly category: string;
    readonly priority: 'critical' | 'high' | 'medium' | 'low';
}
export interface QaCatalogAgent {
    readonly name: string;
    readonly spec: string;
    readonly category: string;
}
export interface QaAlias {
    readonly name: string;
    readonly target: string;
}
export interface QaCatalog {
    readonly schemaVersion: 1;
    readonly upstream: {
        readonly name: string;
        readonly repository: string;
        readonly version: string;
        readonly commit: string;
        readonly license: string;
        readonly copyright: string;
    };
    readonly skills: readonly QaCatalogSkill[];
    readonly agents: readonly QaCatalogAgent[];
    readonly aliases: readonly QaAlias[];
    readonly templates: {
        readonly skill: string;
        readonly agent: string;
    };
}
export interface QaHistoryRecord {
    readonly date: string;
    readonly result: string;
    readonly report?: string;
}
export interface QaHistoryEntry {
    readonly static?: QaHistoryRecord;
    readonly spec?: QaHistoryRecord;
    readonly category?: QaHistoryRecord;
}
export interface QaHistory {
    readonly schemaVersion: 1;
    readonly entries: Readonly<Record<string, QaHistoryEntry>>;
}
export interface QaCheck {
    readonly id: string;
    readonly label: string;
    readonly status: QaCheckStatus;
    readonly detail: string;
}
export interface QaStaticSkillResult {
    readonly kind: 'skill';
    readonly name: string;
    readonly path: string;
    readonly verdict: QaStaticVerdict;
    readonly checks: readonly QaCheck[];
}
/** Role cards are prompts, so upstream's agent static mode is observational only. */
export interface QaStaticAgentResult {
    readonly kind: 'agent';
    readonly name: string;
    readonly path: string;
    readonly verdict: null;
    readonly checks: readonly QaCheck[];
}
export interface QaStaticReport {
    readonly mode: 'static';
    readonly scope: QaScope;
    readonly root: string;
    readonly target: string;
    readonly total: number;
    readonly checked: number;
    readonly skills: readonly QaStaticSkillResult[];
    readonly agents: readonly QaStaticAgentResult[];
    readonly summary: {
        readonly compliant: number;
        readonly warnings: number;
        readonly nonCompliant: number;
        readonly notAssessed: number;
    };
}
export interface QaAuditRow {
    readonly name: string;
    readonly kind: QaEntryKind;
    readonly catalogued: boolean;
    readonly aliasOf?: string;
    readonly category?: string;
    readonly priority?: string;
    readonly hasSpec: boolean;
    readonly specPath?: string;
    readonly lastStatic?: string;
    readonly lastStaticResult?: string;
    readonly lastSpec?: string;
    readonly lastSpecResult?: string;
    readonly lastCategory?: string;
    readonly lastCategoryResult?: string;
    readonly present: boolean;
}
export interface QaAuditReport {
    readonly mode: 'audit';
    readonly scope: QaScope;
    readonly root: string;
    readonly assets: string;
    readonly skills: readonly QaAuditRow[];
    readonly agents: readonly QaAuditRow[];
    readonly aliases: readonly QaAlias[];
    readonly missingFromCatalog: readonly string[];
    readonly missingTargets: readonly string[];
    readonly missingSpecs: readonly string[];
    readonly counts: {
        readonly skills: number;
        readonly agents: number;
        readonly skillSpecs: number;
        readonly agentSpecs: number;
        readonly aliases: number;
    };
}
export interface QaContextFile {
    readonly path: string;
    readonly role: string;
    readonly content: string;
}
export interface QaSpecContext {
    readonly path: string;
    readonly content: string;
}
export interface QaRubricContext {
    readonly path: string;
    readonly category: string;
    readonly section: string;
}
export interface QaContextReport {
    readonly mode: 'context';
    readonly scope: QaScope;
    readonly root: string;
    readonly name: string;
    readonly kind: QaEntryKind;
    readonly evaluation: 'spec' | 'category';
    readonly category: string;
    readonly rubricCategory: string;
    readonly target: readonly QaContextFile[];
    readonly context: readonly QaContextFile[];
    readonly spec?: QaSpecContext;
    readonly rubric?: QaRubricContext;
    readonly verdicts: readonly string[];
    readonly note: string;
}
export interface QaRecordResult {
    readonly mode: 'record';
    readonly scope: 'workspace';
    readonly name: string;
    readonly dimension: 'static' | 'spec' | 'category';
    readonly verdict: string;
    readonly date: string;
    readonly historyPath: string;
    readonly reportPath?: string;
}
export interface QaValidationIssue {
    readonly code: string;
    readonly path: string;
    readonly message: string;
}
export interface QaValidationReport {
    readonly mode: 'validate';
    readonly scope: QaScope;
    readonly assets: string;
    readonly valid: boolean;
    readonly issues: readonly QaValidationIssue[];
    readonly counts: {
        readonly skills: number;
        readonly agents: number;
        readonly specs: number;
        readonly templates: number;
        readonly rubricMetrics: number;
    };
}
