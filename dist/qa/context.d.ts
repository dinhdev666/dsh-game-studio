/** Build the complete read-only context for spec and category review. */
import { type QaEnvironment } from './assets.js';
import type { QaContextReport } from './types.js';
export type QaEvaluation = 'spec' | 'category';
export declare function buildQaContext(env: QaEnvironment, name: string, evaluation: QaEvaluation): QaContextReport;
export declare function formatContextReport(report: QaContextReport): string;
