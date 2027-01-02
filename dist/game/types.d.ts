/** Shared report shapes for native game verification and provenance. */
export interface GameCheckIssue {
    code: string;
    severity: 'error' | 'warning';
    path: string;
    message: string;
}
export interface GameCheckReport {
    target: string;
    ok: boolean;
    checkedFiles: number;
    scanComplete: boolean;
    skippedFiles: number;
    issues: GameCheckIssue[];
}
export interface GameProvenanceFile {
    path: string;
    sha256: string;
    bytes: number;
}
export interface GameProvenanceReport {
    target: string;
    ok: boolean;
    file: string;
    files: GameProvenanceFile[];
    issues: GameCheckIssue[];
}
