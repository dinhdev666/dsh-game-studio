/** Packaged QA asset loading and path resolution. */
import type { QaCatalog, QaCatalogAgent, QaCatalogSkill, QaHistory, QaHistoryRecord, QaRubricContext, QaScope } from './types.js';
export declare const QA_ASSET_DIR = "qa";
export declare const QA_HISTORY_DIR = ".dsh/qa-state";
export declare const QA_HISTORY_FILE = "records.json";
export declare const QA_SKILL_VERDICTS: readonly ["COMPLIANT", "WARNINGS", "NON-COMPLIANT", "NOT ASSESSED"];
export declare const QA_SPEC_VERDICTS: readonly ["PASS", "PARTIAL", "FAIL", "NOT ASSESSED"];
export declare const QA_CATEGORY_VERDICTS: readonly ["PASS", "WARNINGS", "FAIL", "NOT ASSESSED"];
export declare const QA_SKILL_CATEGORIES: readonly ["gate", "review", "authoring", "readiness", "pipeline", "analysis", "team", "sprint", "utility"];
export declare const QA_AGENT_CATEGORIES: readonly ["director", "lead", "specialist", "engine", "qa", "operations"];
export declare const QA_PRIORITIES: readonly ["critical", "high", "medium", "low"];
export interface QaEnvironment {
    readonly packageRoot: string;
    readonly root: string;
    readonly scope: QaScope;
    readonly assetsDir: string;
    readonly skillsDir: string;
    readonly agentsDir: string;
    readonly docsDir: string;
    readonly stateDir?: string;
}
export declare function toPosix(path: string): string;
/** Resolve a catalog-relative path without allowing absolute or parent escapes. */
export declare function resolveInside(root: string, relativePath: string): string | undefined;
export declare function isInside(root: string, candidate: string): boolean;
/** Resolve the selected runtime scope. Workspace is preferred after initialization. */
export declare function resolveQaEnvironment(options: {
    readonly packageRoot: string;
    readonly root?: string;
    readonly scope?: QaScope;
}): QaEnvironment;
/** Read and structurally validate the packaged catalog. */
export declare function loadQaCatalog(assetsDir: string): QaCatalog;
export declare function findCatalogEntry(catalog: QaCatalog, name: string): QaCatalogSkill | QaCatalogAgent | undefined;
export declare function loadQaText(assetsDir: string, relativePath: string): string;
/** Extract one rubric section, preferring the agent-category area for agent metrics. */
export declare function readRubricSection(assetsDir: string, category: string, kind: 'skill' | 'agent'): QaRubricContext;
export declare function defaultQaHistory(): QaHistory;
export declare function loadQaHistory(env: QaEnvironment): QaHistory;
export type { QaHistoryRecord };
