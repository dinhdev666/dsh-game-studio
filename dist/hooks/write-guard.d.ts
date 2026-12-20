/**
 * Native write advisories.
 *
 * These checks observe a file mutation after it succeeded and attach a
 * model-visible warning without rolling back the write. The snapshot taken
 * before dispatch lets them report what changed without blocking the tool.
 */
import { type StudioWorkspace } from './workspace.js';
import type { HookAgentLike } from './types.js';
export interface FileSnapshot {
    readonly absolute: string;
    readonly relative: string;
    readonly existed: boolean;
    readonly content?: string;
}
interface YamlLeaf {
    readonly path: string;
    readonly value: string;
    readonly line: number;
}
/** Capture pre-dispatch state for every file target a mutation tool names. */
export declare function snapshotMutationTargets(workspace: StudioWorkspace, exec: {
    readonly name: string;
    readonly arguments: unknown;
}): FileSnapshot[];
/** True when the calling agent's durable header identifies delegated work. */
export declare function isSubagentCaller(agent: HookAgentLike | undefined): boolean;
/** Scalar leaves of the studio YAML subset, with line numbers, mirroring yaml-helper.sh. */
export declare function yamlLeaves(text: string): YamlLeaf[];
/** Collect every native write-guard advisory for one successful file mutation. */
export declare function writeGuardAdvisories(workspace: StudioWorkspace, exec: {
    readonly name: string;
    readonly arguments: unknown;
    readonly agent?: HookAgentLike;
}, snapshots: readonly FileSnapshot[]): string[];
/** Format the write-guard advisory for the model-visible tool result. */
export declare function formatWriteAdvisory(relativePaths: readonly string[], warnings: readonly string[]): string;
/** Format an asset validation finding, or an empty string when the file is clean. */
export declare function checkAssetPath(workspace: StudioWorkspace, relative: string): {
    readonly warnings: string[];
    readonly errors: string[];
};
/** Format asset validation output appended to the tool result. */
export declare function formatAssetAdvisory(warnings: readonly string[], errors: readonly string[]): string;
/** Native skill-change advisory, matching upstream's static-test reminder. */
export declare function skillChangeAdvisory(relative: string): string;
export declare function sourceExtension(relative: string): boolean;
export {};
