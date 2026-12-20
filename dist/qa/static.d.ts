/** Deterministic DSH-native structural review for skills and role cards. */
import { type QaEnvironment } from './assets.js';
import type { QaStaticReport } from './types.js';
/** Run static checks on one name or all skills and role cards in the selected scope. */
export declare function runQaStatic(env: QaEnvironment, target?: string): QaStaticReport;
export declare function formatStaticReport(report: QaStaticReport): string;
