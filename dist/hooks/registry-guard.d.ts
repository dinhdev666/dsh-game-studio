/**
 * Native registry advisory.
 *
 * The entity and technical-requirement registries are append-only: entries may
 * change status but are never deleted or renumbered, and statuses must come
 * from the registry's allowed vocabulary. The check compares the pre-write
 * snapshot with the file left on disk and warns without rolling back.
 */
import type { FileSnapshot } from './write-guard.js';
/** Build model-visible registry warnings for snapshots whose file changed. */
export declare function registryGuardAdvisories(snapshots: readonly FileSnapshot[]): string[];
