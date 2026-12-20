/**
 * Hook-side configuration cache and preference precedence.
 *
 * Configuration is read once per file version and reused across guarded tool
 * calls. Invalidating on mtime/ctime/size keeps edits visible, and local
 * overrides only participate when the documented `project.yaml` base exists.
 */
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadStudioConfig } from '../config/studio-config.js';
const CONFIG_CACHE_LIMIT = 16;
const configCache = new Map();
function fileVersion(path) {
    try {
        const stats = statSync(path, { bigint: true });
        return `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`;
    }
    catch {
        return 'missing';
    }
}
function configKey(root) {
    return `${fileVersion(join(root, 'project.yaml'))}|${fileVersion(join(root, 'project.local.yaml'))}`;
}
function deepFreeze(value) {
    if (typeof value !== 'object' || value === null || Object.isFrozen(value))
        return value;
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) {
        deepFreeze(value[key]);
    }
    return value;
}
/** Load a project config, reusing the parsed snapshot until a file changes. */
export function cachedStudioConfig(root) {
    const absolute = resolve(root);
    const key = configKey(absolute);
    const cached = configCache.get(absolute);
    if (cached !== undefined && cached.key === key)
        return cached.config;
    // The cached snapshot is shared across hook calls and callers; freeze it so
    // one call cannot mutate what another observes.
    const config = deepFreeze(loadStudioConfig(absolute));
    if (configCache.size >= CONFIG_CACHE_LIMIT) {
        const oldest = configCache.keys().next().value;
        if (oldest !== undefined)
            configCache.delete(oldest);
    }
    configCache.set(absolute, { key, config });
    return config;
}
/** Drop cached configuration snapshots; intended for tests and diagnostics. */
export function clearHookConfigCache() {
    configCache.clear();
}
/**
 * Preference sources in precedence order. An orphan `project.local.yaml`
 * never participates because the documented contract ignores it without a
 * `project.yaml` base.
 */
export function preferenceSources(config) {
    if (config.local?.exists === true && config.base.exists)
        return [config.local, config.base];
    return [config.base];
}
//# sourceMappingURL=config-cache.js.map