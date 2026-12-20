/** Coverage audit over the selected DSH catalog and workspace copy. */
import { type QaEnvironment } from './assets.js';
import type { QaAuditReport } from './types.js';
export declare function historyKey(kind: 'skill' | 'agent', name: string): string;
export declare function runQaAudit(env: QaEnvironment): QaAuditReport;
export declare function formatAuditReport(report: QaAuditReport): string;
