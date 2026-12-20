/** Deterministic baseline comparison for QA results. */
import { type QaEnvironment } from './assets.js';
import type { QaCompareReport } from './types.js';
export interface CompareQaOptions {
    readonly baselinePath: string;
}
/** Compare current workspace history with one explicit baseline history snapshot. */
export declare function runQaCompare(env: QaEnvironment, options: CompareQaOptions): QaCompareReport;
export declare function formatQaCompareReport(report: QaCompareReport): string;
