/**
 * Cached, non-blocking plugin update notice.
 *
 * Upstream checks a GitHub release cache at most once a day and never waits
 * for the network. The same contract is kept here, for DSH Game Studio's own
 * repository. `updates.check: false` (local then project) and CI disable it.
 */
export declare const UPDATE_REPOSITORY = "dinhdev666/dsh-game-studio";
export declare const UPDATE_CHECK_INTERVAL_SECONDS = 86400;
export interface UpdateOptions {
    readonly currentVersion: string;
    readonly repository?: string;
    readonly cacheDir?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly now?: () => number;
    readonly fetchImpl?: typeof fetch;
    readonly allowNetwork?: boolean;
}
interface UpdateCache {
    readonly checked: number;
    readonly latest: string;
    readonly error?: string;
}
/** True unless updates.check is false in local or project config, or CI is set. */
export declare function updatesEnabled(root: string, env?: Readonly<Record<string, string | undefined>>): boolean;
/** Strict x.y.z comparison; suffixes such as -dev are ignored. */
export declare function isNewerVersion(candidate: string, current: string): boolean;
/**
 * Return a one-line notice when the cached latest release is newer. A missing
 * or stale cache schedules one background refresh when networking is allowed;
 * this function itself never waits for the network.
 */
export declare function updateNotice(root: string, options: UpdateOptions): string;
/** Reset internal pending set for deterministic tests. */
export declare function resetUpdateRefreshState(): void;
/** Synchronous refresh helper for the CLI; returns the cache state after the attempt. */
export declare function refreshUpdateCache(options: UpdateOptions): Promise<UpdateCache>;
/** Read cache only; exposed for CLI display and tests. */
export declare function readUpdateCache(options: UpdateOptions): UpdateCache;
/** True when a cache file already exists. */
export declare function hasUpdateCache(options: UpdateOptions): boolean;
export {};
