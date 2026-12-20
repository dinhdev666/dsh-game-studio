/** CLI adapter for `dsh-game-studio qa ...`; pure Node, no shell helpers. */
export interface QaCliOptions {
    /** Installed package root or copied runtime root. Defaults relative to this module. */
    readonly packageRoot?: string;
    /** Project working directory. Defaults to process.cwd(). */
    readonly cwd?: string;
    readonly stdout?: (text: string) => void;
    readonly stderr?: (text: string) => void;
    readonly now?: () => Date;
    readonly stdin?: () => string;
}
/** Execute QA arguments (with or without a leading `qa`) and return an exit code. */
export declare function runQaCli(argv: readonly string[], options?: QaCliOptions): number;
