/**
 * Hook-side configuration cache and preference precedence.
 *
 * Configuration is read once per file version and reused across guarded tool
 * calls. Invalidating on mtime/ctime/size keeps edits visible, and local
 * overrides only participate when the documented `project.yaml` base exists.
 */
import { type StudioProjectConfig } from '../config/studio-config.js';
import type { ParsedYaml } from '../config/yaml.js';
/** Load a project config, reusing the parsed snapshot until a file changes. */
export declare function cachedStudioConfig(root: string): StudioProjectConfig;
/** Drop cached configuration snapshots; intended for tests and diagnostics. */
export declare function clearHookConfigCache(): void;
/**
 * Preference sources in precedence order. An orphan `project.local.yaml`
 * never participates because the documented contract ignores it without a
 * `project.yaml` base.
 */
export declare function preferenceSources(config: StudioProjectConfig): readonly ParsedYaml[];
