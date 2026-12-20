/** Integrity validation for the packaged native QA assets. */
import { type QaEnvironment } from './assets.js';
import type { QaValidationReport } from './types.js';
export declare const QA_EXPECTED: {
    readonly skills: 75;
    readonly agents: 49;
    readonly specs: 124;
    readonly templates: 2;
    readonly skillMetrics: 40;
    readonly agentMetrics: 17;
    readonly skillCases: 541;
    readonly agentCases: 257;
};
/** Validate catalog, specs, rubric, templates, attribution, and packaged target coverage. */
export declare function validateQaAssets(env: QaEnvironment): QaValidationReport;
export declare function formatValidationReport(report: QaValidationReport): string;
