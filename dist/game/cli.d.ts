/** CLI adapter for native game verification and provenance commands. */
export declare function runGameCli(argv: readonly string[], options?: {
    cwd?: string;
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
}): number;
