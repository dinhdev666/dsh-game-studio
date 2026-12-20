/** Size budgets for QA context, references and recorded reports. */
export declare const QA_LIMITS: {
    /** One SKILL.md or role-card prompt. */
    readonly skillFileBytes: number;
    /** One Markdown file under `references/`. */
    readonly referenceFileBytes: number;
    /** All reviewed reference files for one skill. */
    readonly referencesTotalBytes: number;
    /** Project guidance or shared studio rules loaded into context. */
    readonly contextFileBytes: number;
    /** One packaged spec file. */
    readonly specFileBytes: number;
    /** The packaged quality rubric. */
    readonly rubricFileBytes: number;
    /** All content returned in one context report. */
    readonly totalContextBytes: number;
    /** A report supplied to `qa record`. */
    readonly reportBytes: number;
};
export interface QaTrimResult {
    readonly content: string;
    readonly truncated: boolean;
    readonly bytes: number;
}
/** Trim UTF-8 text at a byte budget without leaving a broken code point. */
export declare function trimUtf8(content: string, maxBytes: number, label: string): QaTrimResult;
export declare function utf8Size(content: string): number;
