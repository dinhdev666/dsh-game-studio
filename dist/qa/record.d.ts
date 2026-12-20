/** Validated, workspace-local result recording for the QA harness. */
import { type QaEnvironment } from './assets.js';
import type { QaRecordResult } from './types.js';
export type QaRecordDimension = 'static' | 'spec' | 'category';
export interface RecordQaOptions {
    readonly dimension: QaRecordDimension;
    readonly name: string;
    readonly verdict: string;
    readonly date?: string;
    readonly report?: string;
    /** Record a catalogued target that is absent from this workspace copy. */
    readonly allowMissing?: boolean;
    readonly now?: () => Date;
}
/** Record one reviewed result. Only initialized workspaces are writable. */
export declare function recordQaResult(env: QaEnvironment, options: RecordQaOptions): QaRecordResult;
export declare function formatRecordResult(result: QaRecordResult): string;
