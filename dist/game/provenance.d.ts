import type { GameProvenanceReport } from './types.js';
/**
 * Hash every regular file in a game folder with sha256.
 * Without write:true nothing is written; an existing provenance.json is compared instead.
 * With write:true provenance.json is refreshed atomically.
 */
export declare function writeGameProvenance(target: string, options?: {
    write?: boolean;
}): GameProvenanceReport;
