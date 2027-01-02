/**
 * Workspace initialization, integrity checking, and status for DSH Game Studio.
 *
 * Initialization is local to one project: it copies the packaged studio
 * runtime into `<project>/.dsh`, installs a self-contained CLI copy, and adds
 * the template `project.yaml` only when the project has none. Existing files
 * are preserved unless the caller explicitly requests a refresh.
 *
 * All writes reject symlinked destination components and use a no-follow
 * temporary file plus rename, so a repository cannot redirect initialization
 * writes outside the project.
 */
import { STUDIO_LAUNCHER, STUDIO_MARKER } from '../paths.js';
export { STUDIO_LAUNCHER, STUDIO_MARKER };
/** Current on-disk workspace schema written by this package. */
export declare const STUDIO_SCHEMA_VERSION = 1;
export interface InitOptions {
    readonly target: string;
    readonly packageRoot: string;
    readonly dryRun?: boolean;
    readonly refresh?: boolean;
    readonly backup?: boolean | string;
}
/** Planned file operations; a dry run reports the same plan it would apply. */
export interface WorkspaceFilePlan {
    readonly added: readonly string[];
    readonly updated: readonly string[];
    readonly removed: readonly string[];
    readonly preserved: readonly string[];
}
/** Marker migration details for `init --refresh --dry-run --json`. */
export interface WorkspaceMigrationPlan {
    readonly from: number | undefined;
    readonly to: number;
    readonly required: boolean;
    readonly compatible: boolean;
    readonly actions: readonly string[];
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
    readonly backup?: string;
    readonly plan: WorkspaceFilePlan;
    readonly migration: WorkspaceMigrationPlan;
}
export type StudioMarkerStatus = 'absent' | 'valid' | 'migratable' | 'future' | 'malformed';
export interface StudioMarker {
    readonly name: string;
    readonly schemaVersion: number;
    readonly version: string;
}
export interface StudioMarkerInspection {
    readonly status: StudioMarkerStatus;
    readonly path: string;
    readonly supportedVersion: number;
    readonly managedFiles: readonly string[];
    readonly marker?: StudioMarker;
    readonly reason?: string;
}
/** Inspect marker validity, compatibility, and the managed-file record. */
export declare function inspectStudioMarker(targetInput: string): StudioMarkerInspection;
/** Read the initialized-workspace marker, if it is compatible. */
export declare function readStudioMarker(target: string): StudioMarker | undefined;
/** True when `target` carries a compatible studio initialization marker. */
export declare function isInitializedStudio(target: string): boolean;
/**
 * Initialize a project with the packaged studio runtime.
 *
 * @throws when the package payload is missing, a destination contains a
 * symlink, the marker schema is newer than this runtime, or a write fails.
 */
export declare function initializeWorkspace(options: InitOptions): InitResult;
export interface StudioStatus {
    readonly target: string;
    readonly initialized: boolean;
    readonly version?: string;
    readonly stage: string;
    readonly rigor: string;
    readonly skillsInstalled: number;
    readonly schemaVersion?: number;
    readonly schemaState: StudioMarkerStatus;
    readonly schemaWarning?: string;
}
/** Observe the local studio state without modifying files. */
export declare function studioStatus(targetInput: string): StudioStatus;
export interface WorkspaceDoctorIssue {
    readonly path: string;
    readonly reason: string;
}
/** Read-only integrity report for installed managed files. */
export interface WorkspaceDoctorReport {
    readonly target: string;
    readonly status: 'healthy' | 'warnings' | 'failures';
    readonly healthy: boolean;
    readonly checked: number;
    readonly missing: readonly string[];
    readonly modified: readonly string[];
    readonly obsolete: readonly string[];
    readonly errors: readonly WorkspaceDoctorIssue[];
    readonly warnings: readonly WorkspaceDoctorIssue[];
    readonly suggestions: readonly string[];
}
/**
 * Verify installed managed files against the packaged manifest. This function
 * never writes and never follows a symlinked managed file.
 */
export declare function doctorWorkspace(options: {
    target: string;
    packageRoot: string;
}): WorkspaceDoctorReport;
