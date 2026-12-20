/**
 * Structural contracts for the native DSH hook engine.
 *
 * The engine deliberately depends on shapes rather than runtime packages: the
 * host plugin adapts its Cordis context to {@link HooksHost}, and tests use
 * small fakes. All optional services are resolved defensively.
 */
export type HookListener = (...args: any[]) => unknown;
export interface HookSessionLike {
    readonly id?: string;
    readonly header?: {
        readonly cwd?: string;
    };
}
export interface HookAgentLike {
    readonly id?: string;
    readonly session?: HookSessionLike;
    readonly ctx?: unknown;
}
export interface HookContentBlock {
    readonly type: string;
    readonly text?: string;
    readonly [key: string]: unknown;
}
export interface HookToolResultLike {
    readonly isError?: boolean;
    readonly value?: unknown;
    readonly content?: readonly HookContentBlock[];
    readonly error?: unknown;
    readonly [key: string]: unknown;
}
export interface HookToolExecutionLike {
    readonly name: string;
    readonly arguments: unknown;
    readonly agent?: HookAgentLike;
    readonly host?: {
        readonly cwd?: string;
    };
    readonly signal?: AbortSignal;
}
export interface HookToolErrorInfo {
    readonly name: string;
    readonly code: string;
    readonly reason?: string;
}
export type HookPreToolDecision = {
    kind: 'allow';
} | {
    kind: 'deny';
    reason: string;
    info?: HookToolErrorInfo;
} | {
    kind: 'cancel';
} | {
    kind: 'ask';
    reason?: string;
    displayReason?: {
        readonly en: string;
        readonly [locale: string]: string;
    };
};
export type HookPostToolDecision = {
    kind: 'accept';
    content?: HookContentBlock[];
    value?: never;
    additionalContexts?: unknown[];
} | {
    kind: 'accept';
    value: unknown;
    content?: never;
    additionalContexts?: unknown[];
} | {
    kind: 'block';
    feedback: HookContentBlock[];
    info?: HookToolErrorInfo;
    additionalContexts?: unknown[];
};
export interface WorkingDirectoryLike {
    get(session: unknown): string | undefined;
}
export interface HookAssembleContext {
    readonly session?: unknown;
    readonly agent?: unknown;
    readonly scope?: unknown;
}
export interface PromptContextContribution {
    readonly name: string;
    readonly order: number;
    readonly text: string | ((context: HookAssembleContext) => string);
    readonly interpolate?: boolean;
}
export interface SystemPromptLike {
    context(contribution: PromptContextContribution): (() => void) | void;
    getContextOrder?(name: string): number;
}
export interface HookLoggerLike {
    info?(message: string): void;
    warn?(message: string): void;
    error?(message: string): void;
}
/** Minimal host surface. Cordis contexts and small test doubles both satisfy it. */
export interface HooksHost {
    on(event: string, listener: HookListener): (() => void) | void;
    readonly workingDirectory?: WorkingDirectoryLike | undefined;
    readonly systemPrompt?: SystemPromptLike | undefined;
    readonly logger?: HookLoggerLike | undefined;
    get?(name: string): unknown;
}
export interface StudioHookOptions {
    readonly logger?: HookLoggerLike | undefined;
    /** Clock used by lifecycle audit records; injectable for deterministic tests. */
    readonly now?: (() => Date) | undefined;
    readonly ruleAdvisories?: boolean | undefined;
    readonly gitSafety?: boolean | undefined;
    readonly generatedFileGuard?: boolean | undefined;
    readonly studioContext?: boolean | undefined;
    readonly agentAuditLog?: boolean | undefined;
    readonly readGuard?: boolean | undefined;
    readonly writeGuard?: boolean | undefined;
    readonly registryGuard?: boolean | undefined;
    readonly assetValidation?: boolean | undefined;
    readonly skillChangeAdvisories?: boolean | undefined;
    readonly shellAdvisories?: boolean | undefined;
    readonly commitValidation?: boolean | undefined;
    readonly sensitivePaths?: boolean | undefined;
    readonly orientation?: boolean | undefined;
    readonly sessionStop?: boolean | undefined;
    /** Enable the cached plugin update notice (production plugin entry passes true). */
    readonly updatesCheck?: boolean | undefined;
    readonly allowNetworkUpdates?: boolean | undefined;
    readonly currentVersion?: string | undefined;
}
export interface StudioHookCapability {
    readonly id: string;
    readonly kind: 'tool-result-enrichment' | 'pre-action-guard' | 'prompt-context' | 'lifecycle-log';
    readonly events: readonly string[];
    readonly tools?: readonly string[];
    readonly scope: 'initialized-project';
    readonly summary: string;
}
