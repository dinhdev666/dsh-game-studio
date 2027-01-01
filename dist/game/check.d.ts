import type { GameCheckReport } from './types.js';
/** Verify a game folder for offline safety, ad compliance, self-test contract and metadata. */
export declare function checkGameDirectory(target: string, options?: {
    strict?: boolean;
}): GameCheckReport;
