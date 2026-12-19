/**
 * Workspace initialization and status for DSH Game Studio.
 *
 * Initialization is local to one project: it copies the packaged studio
 * runtime into `<project>/.dsh`, installs a self-contained CLI copy, and adds
 * the template `project.yaml` only when the project has none. Existing files
 * are preserved unless the caller explicitly requests a refresh.
 */
import { STUDIO_LAUNCHER, STUDIO_MARKER } from '../paths.js';
export { STUDIO_LAUNCHER, STUDIO_MARKER };
export declare const STUDIO_SCHEMA_VERSION = 1;
export interface InitOptions {
    readonly target: string;
    readonly packageRoot: string;
    readonly dryRun?: boolean;
    readonly refresh?: boolean;
}
export interface InitResult {
    readonly target: string;
    readonly version: string;
    readonly alreadyInitialized: boolean;
    readonly dryRun: boolean;
    readonly refresh: boolean;
    readonly copied: readonly string[];
    readonly skippedExisting: readonly string[];
    readonly runtimeRefreshed: boolean;
}
/** Read the initialized-workspace marker, if it is valid. */
export declare function readStudioMarker(target: string): {
    name: string;
    schemaVersion: number;
    version: string;
} | undefined;
/** True when `target` carries a valid studio initialization marker. */
export declare function isInitializedStudio(target: string): boolean;
/**
 * Initialize a project with the packaged studio runtime.
 *
 * @throws when the package payload is missing or a filesystem write fails.
 */
export declare function initializeWorkspace(options: InitOptions): InitResult;
export interface StudioStatus {
    readonly target: string;
    readonly initialized: boolean;
    readonly version?: string;
    readonly stage: string;
    readonly rigor: string;
    readonly skillsInstalled: number;
}
/** Observe the local studio state without modifying files. */
export declare function studioStatus(targetInput: string): StudioStatus;
