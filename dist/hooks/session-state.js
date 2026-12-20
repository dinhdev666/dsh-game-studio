/**
 * Native session checkpoint bookkeeping.
 *
 * DSH has no upstream Stop/PreCompact hooks. Their durable outcomes are kept
 * here instead: a turn-end archive of active.md when its hash changes, a
 * short git activity summary, and a compaction marker when a session resumes
 * from compaction. `features.session_state: off` disables the pipeline.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { scalarAt } from '../config/yaml.js';
import { cachedStudioConfig, preferenceSources } from './config-cache.js';
import { formatAuditTimestamp } from './workspace.js';
function enabled(workspace) {
    try {
        const config = cachedStudioConfig(workspace.root);
        for (const source of preferenceSources(config)) {
            if (source?.exists !== true)
                continue;
            const value = scalarAt(source.data, 'features.session_state');
            if (value === 'off' || value === 'false')
                return false;
            if (value === 'on' || value === 'true')
                return true;
        }
        return true;
    }
    catch {
        return true;
    }
}
function writePrivate(path, content) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
}
function git(root, args) {
    try {
        const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 2500, maxBuffer: 1024 * 1024 });
        return result.error === undefined && result.status === 0 ? result.stdout.replace(/\r/gu, '').trimEnd() : '';
    }
    catch {
        return '';
    }
}
/** Append a compaction marker when DSH reports a session resumed from compaction. */
export function appendCompactionLog(workspace, date) {
    if (!enabled(workspace))
        return;
    const directory = join(workspace.root, 'production/session-logs');
    mkdirSync(directory, { recursive: true });
    appendFileSync(join(directory, 'compaction-log.txt'), `Context compaction occurred at ${date.toISOString()}.\n`, 'utf8');
}
/** Archive changed session state and recent git activity at the end of a turn. */
export function archiveSessionState(workspace, date) {
    if (!enabled(workspace))
        return;
    const logs = join(workspace.root, 'production/session-logs');
    const statePath = join(workspace.root, 'production/session-state/active.md');
    const timestamp = formatAuditTimestamp(date);
    try {
        mkdirSync(logs, { recursive: true });
        if (existsSync(statePath)) {
            const state = readFileSync(statePath);
            const hash = createHash('sha256').update(state).digest('hex');
            const hashPath = join(logs, '.active-state.hash');
            let previous = '';
            try {
                previous = readFileSync(hashPath, 'utf8').trim();
            }
            catch {
                previous = '';
            }
            if (previous !== hash) {
                appendFileSync(join(logs, 'session-log.md'), `## Archived Session State: ${timestamp}\n${state.toString('utf8').replace(/\r\n?/gu, '\n')}---\n\n`, 'utf8');
                writePrivate(hashPath, `${hash}\n`);
            }
        }
    }
    catch {
        // Bookkeeping is best effort.
    }
    try {
        const recentCommits = git(workspace.root, ['log', '--oneline', '--since=8 hours ago']);
        const modifiedFiles = git(workspace.root, ['diff', '--name-only']);
        if (recentCommits.length === 0 && modifiedFiles.length === 0)
            return;
        const summary = `${recentCommits}\n---\n${modifiedFiles}`;
        const hash = createHash('sha256').update(summary).digest('hex');
        const hashPath = join(logs, '.session-end.hash');
        let previous = '';
        try {
            previous = readFileSync(hashPath, 'utf8').trim();
        }
        catch {
            previous = '';
        }
        if (previous === hash)
            return;
        const lines = [`## Session End: ${timestamp}`];
        if (recentCommits.length > 0)
            lines.push('### Commits', recentCommits);
        if (modifiedFiles.length > 0)
            lines.push('### Uncommitted Changes', modifiedFiles);
        lines.push('---', '');
        appendFileSync(join(logs, 'session-log.md'), `${lines.join('\n')}\n`, 'utf8');
        writePrivate(hashPath, `${hash}\n`);
    }
    catch {
        // Git activity is optional outside a repository.
    }
}
//# sourceMappingURL=session-state.js.map