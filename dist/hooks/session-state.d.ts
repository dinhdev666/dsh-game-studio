/**
 * Native session checkpoint bookkeeping.
 *
 * DSH has no upstream Stop/PreCompact hooks. Their durable outcomes are kept
 * here instead: a turn-end archive of active.md when its hash changes, a
 * short git activity summary, and a compaction marker when a session resumes
 * from compaction. `features.session_state: off` disables the pipeline.
 */
import { type StudioWorkspace } from './workspace.js';
/** Append a compaction marker when DSH reports a session resumed from compaction. */
export declare function appendCompactionLog(workspace: StudioWorkspace, date: Date): void;
/** Archive changed session state and recent git activity at the end of a turn. */
export declare function archiveSessionState(workspace: StudioWorkspace, date: Date): void;
