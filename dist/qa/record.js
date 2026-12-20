/** Validated, workspace-local result recording for the QA harness. */
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findCatalogEntry, inspectQaHistory, isValidQaTargetName, loadQaCatalog, QA_CATEGORY_VERDICTS, QA_HISTORY_FILE, QA_SKILL_VERDICTS, QA_SPEC_VERDICTS, resolveInside, } from './assets.js';
import { historyKey } from './audit.js';
import { QA_LIMITS } from './limits.js';
const HISTORY_LOCK = '.records.lock';
const HISTORY_LOCK_TIMEOUT_MS = 10_000;
const HISTORY_LOCK_STALE_MS = 30_000;
function localDate(now) {
    const year = String(now.getFullYear()).padStart(4, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}
function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value))
        return false;
    const [year, month, day] = value.split('-').map(Number);
    if (year === undefined || month === undefined || day === undefined)
        return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function allowedVerdicts(dimension) {
    if (dimension === 'static')
        return QA_SKILL_VERDICTS;
    if (dimension === 'spec')
        return QA_SPEC_VERDICTS;
    return QA_CATEGORY_VERDICTS;
}
function targetExists(env, name, kind) {
    const path = kind === 'skill' ? join(env.skillsDir, name, 'SKILL.md') : join(env.agentsDir, `${name}.md`);
    try {
        return existsSync(path) && statSync(path).isFile();
    }
    catch {
        return false;
    }
}
function sleepSync(milliseconds) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}
/** Serialize read-modify-write cycles across processes with an exclusive lock file. */
function acquireHistoryLock(stateDir) {
    mkdirSync(stateDir, { recursive: true });
    const lockPath = join(stateDir, HISTORY_LOCK);
    const deadline = Date.now() + HISTORY_LOCK_TIMEOUT_MS;
    for (;;) {
        let descriptor;
        try {
            descriptor = openSync(lockPath, 'wx', 0o600);
            writeFileSync(descriptor, `${process.pid}\n`, 'utf8');
            closeSync(descriptor);
            descriptor = undefined;
            let released = false;
            return () => {
                if (released)
                    return;
                released = true;
                try {
                    unlinkSync(lockPath);
                }
                catch { /* another stale-lock holder already removed it */ }
            };
        }
        catch (error) {
            if (descriptor !== undefined) {
                try {
                    closeSync(descriptor);
                }
                catch { /* close failure is not actionable here */ }
            }
            const code = error?.code;
            if (code !== 'EEXIST')
                throw error;
            try {
                if (Date.now() - lstatSync(lockPath).mtimeMs > HISTORY_LOCK_STALE_MS) {
                    unlinkSync(lockPath);
                    continue;
                }
            }
            catch { /* the holder released the lock between the open and the stat */ }
            if (Date.now() >= deadline)
                throw new Error(`timed out waiting for the QA history lock at ${lockPath}`);
            sleepSync(15);
        }
    }
}
function temporarySibling(path) {
    return `${path}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;
}
function removeIfPresent(path) {
    if (path === undefined)
        return;
    try {
        unlinkSync(path);
    }
    catch { /* best-effort cleanup */ }
}
/** Record one reviewed result. Only initialized workspaces are writable. */
export function recordQaResult(env, options) {
    if (env.scope !== 'workspace' || env.stateDir === undefined) {
        throw new Error('result history is writable only in workspace scope; initialize the project or pass --scope workspace');
    }
    const dimension = options.dimension;
    const verdict = options.verdict;
    if (!allowedVerdicts(dimension).includes(verdict)) {
        throw new Error(`invalid ${dimension} verdict '${verdict}'; expected one of ${allowedVerdicts(dimension).join(', ')}`);
    }
    if (!isValidQaTargetName(options.name)) {
        throw new Error(`invalid target name '${options.name}'; expected a lowercase slug such as 'gate-check'`);
    }
    const catalog = loadQaCatalog(env.assetsDir);
    const entry = findCatalogEntry(catalog, options.name);
    if (entry === undefined)
        throw new Error(`'${options.name}' is not a catalogued skill or role card`);
    const kind = catalog.skills.some((item) => item.name === options.name) ? 'skill' : 'agent';
    if (dimension === 'static' && kind !== 'skill')
        throw new Error('static results are recorded for skills only; role-card static review is observational');
    if (!targetExists(env, options.name, kind) && options.allowMissing !== true) {
        throw new Error(`target '${options.name}' does not exist in this workspace; restore it or pass --allow-missing to record anyway`);
    }
    const date = options.date ?? localDate((options.now ?? (() => new Date()))());
    if (!validDate(date))
        throw new Error(`invalid date '${date}'; expected YYYY-MM-DD`);
    const historyPath = resolveInside(env.stateDir, QA_HISTORY_FILE);
    if (historyPath === undefined)
        throw new Error(`invalid QA history path under ${env.stateDir}`);
    let reportRelative;
    let reportPath;
    if (options.report !== undefined) {
        if (options.report.trim().length === 0)
            throw new Error('report content is empty');
        const reportBytes = Buffer.byteLength(options.report);
        if (reportBytes > QA_LIMITS.reportBytes) {
            throw new Error(`report content is ${reportBytes} bytes, exceeding the ${QA_LIMITS.reportBytes}-byte report limit`);
        }
        const filename = `skill-test-${dimension}-${options.name}-${date}.md`;
        reportRelative = `results/${filename}`;
        reportPath = resolveInside(env.stateDir, reportRelative);
        if (reportPath === undefined)
            throw new Error(`invalid report path for '${options.name}': escapes ${env.stateDir}`);
    }
    const release = acquireHistoryLock(env.stateDir);
    try {
        const inspection = inspectQaHistory(env);
        if (inspection.status !== 'ok' && inspection.status !== 'absent') {
            throw new Error(`cannot record: QA history at ${inspection.path} is ${inspection.status}${inspection.reason === undefined ? '' : ` (${inspection.reason})`}; refusing to overwrite it`);
        }
        const history = inspection.history;
        const key = historyKey(kind, options.name);
        const previous = history.entries[key] ?? {};
        const previousRecord = previous[dimension];
        if (previousRecord !== undefined && date < previousRecord.date) {
            throw new Error(`result date ${date} is older than the recorded ${previousRecord.date} for '${options.name}' (${dimension}); backdated results are rejected`);
        }
        const record = {
            date, result: verdict,
            ...(reportRelative === undefined ? {} : { report: reportRelative }),
        };
        const historyEntry = { ...previous, [dimension]: record };
        const entries = { ...history.entries, [key]: historyEntry };
        const next = { schemaVersion: 1, entries };
        let reportTemp;
        let historyTemp;
        let reportBackup;
        try {
            if (options.report !== undefined && reportPath !== undefined) {
                mkdirSync(dirname(reportPath), { recursive: true });
                reportTemp = temporarySibling(reportPath);
                writeFileSync(reportTemp, options.report.endsWith('\n') ? options.report : `${options.report}\n`, 'utf8');
                if (existsSync(reportPath) && statSync(reportPath).isFile())
                    reportBackup = readFileSync(reportPath);
            }
            historyTemp = temporarySibling(historyPath);
            writeFileSync(historyTemp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
            if (reportTemp !== undefined && reportPath !== undefined) {
                renameSync(reportTemp, reportPath);
                reportTemp = undefined;
            }
            try {
                renameSync(historyTemp, historyPath);
                historyTemp = undefined;
            }
            catch (error) {
                // The report is committed before history, so restore or remove it on a failed commit.
                if (reportPath !== undefined) {
                    try {
                        if (reportBackup === undefined)
                            unlinkSync(reportPath);
                        else
                            writeFileSync(reportPath, reportBackup);
                    }
                    catch { /* preserve the original history error */ }
                }
                throw error;
            }
        }
        finally {
            removeIfPresent(reportTemp);
            removeIfPresent(historyTemp);
        }
        return {
            mode: 'record', scope: 'workspace', name: options.name, dimension, verdict, date, historyPath,
            ...(reportPath === undefined ? {} : { reportPath }),
        };
    }
    finally {
        release();
    }
}
export function formatRecordResult(result) {
    return [
        `Recorded ${result.dimension} ${result.verdict} for ${result.name} (${result.date}).`,
        `History: ${result.historyPath}`,
        ...(result.reportPath === undefined ? [] : [`Report: ${result.reportPath}`]),
        '',
    ].join('\n');
}
//# sourceMappingURL=record.js.map