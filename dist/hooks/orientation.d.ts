/**
 * Session orientation and gap observations for initialized workspaces.
 *
 * This is the native DSH counterpart of the upstream session-start and
 * detect-gaps hooks. It only reads files and git metadata; it never mutates a
 * project or advances a stage.
 */
import type { StudioWorkspace } from './workspace.js';
/** Read-only orientation lines appended to the initialized workspace context. */
export declare function buildOrientation(workspace: StudioWorkspace, options?: {
    readonly git?: boolean;
}): string[];
