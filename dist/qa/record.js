/** Validated, workspace-local result recording for the QA harness. */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findCatalogEntry, loadQaCatalog, loadQaHistory, QA_CATEGORY_VERDICTS, QA_HISTORY_FILE, QA_SKILL_VERDICTS, QA_SPEC_VERDICTS, } from './assets.js';
import { historyKey } from './audit.js';
function isoDate(now) {
    return now.toISOString().slice(0, 10);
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
function writeAtomic(path, content) {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, content, 'utf8');
    renameSync(temporary, path);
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
    const catalog = loadQaCatalog(env.assetsDir);
    const entry = findCatalogEntry(catalog, options.name);
    if (entry === undefined)
        throw new Error(`'${options.name}' is not a catalogued skill or role card`);
    const kind = catalog.skills.some((item) => item.name === options.name) ? 'skill' : 'agent';
    if (dimension === 'static' && kind !== 'skill')
        throw new Error('static results are recorded for skills only; role-card static review is observational');
    const date = options.date ?? isoDate((options.now ?? (() => new Date()))());
    if (!validDate(date))
        throw new Error(`invalid date '${date}'; expected YYYY-MM-DD`);
    const history = loadQaHistory(env);
    const key = historyKey(kind, options.name);
    const previous = history.entries[key] ?? {};
    let reportPath;
    let reportRelative;
    if (options.report !== undefined) {
        if (options.report.trim().length === 0)
            throw new Error('report content is empty');
        const filename = `skill-test-${dimension}-${options.name}-${date}.md`;
        reportPath = join(env.stateDir, 'results', filename);
        reportRelative = `results/${filename}`;
        mkdirSync(dirname(reportPath), { recursive: true });
        writeFileSync(reportPath, options.report.endsWith('\n') ? options.report : `${options.report}\n`, 'utf8');
    }
    const record = {
        date, result: verdict,
        ...(reportRelative === undefined ? {} : { report: reportRelative }),
    };
    const historyEntry = { ...previous, [dimension]: record };
    const entries = { ...history.entries, [key]: historyEntry };
    const next = { schemaVersion: 1, entries };
    writeAtomic(join(env.stateDir, QA_HISTORY_FILE), `${JSON.stringify(next, null, 2)}\n`);
    return {
        mode: 'record', scope: 'workspace', name: options.name, dimension, verdict, date,
        historyPath: join(env.stateDir, QA_HISTORY_FILE),
        ...(reportPath === undefined ? {} : { reportPath }),
    };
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