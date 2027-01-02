/** Snapshot current workspace QA history as an explicit comparison baseline. */
import { type QaEnvironment } from './assets.js';
import type { QaScope } from './types.js';
export interface QaBaselineReport {
    readonly mode: 'baseline';
    readonly scope: QaScope;
    readonly root: string;
    readonly historyPath: string;
    readonly baselinePath: string;
    readonly entries: number;
}
export interface QaBaselineOptions {
    readonly baselinePath: string;
}
/** Validate current history and write an atomic baseline snapshot without changing workspace history. */
export declare function writeQaBaseline(env: QaEnvironment, options: QaBaselineOptions): QaBaselineReport;
export declare function formatQaBaselineReport(report: QaBaselineReport): string;
