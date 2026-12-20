/** CLI adapter for `dsh-game-studio qa ...`; pure Node, no shell helpers. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadQaCatalog, resolveQaEnvironment } from './assets.js';
import { runQaAudit, formatAuditReport } from './audit.js';
import { buildQaContext, formatContextReport } from './context.js';
import { formatRecordResult, recordQaResult } from './record.js';
import { formatStaticReport, runQaStatic } from './static.js';
import { formatValidationReport, validateQaAssets } from './validate.js';
class QaUsageError extends Error {
}
const QA_USAGE = [
    'DSH Game Studio QA harness',
    '',
    'Usage:',
    '  dsh-game-studio qa static [name|all|agent <name>] [--scope workspace|package] [--root DIR] [--json]',
    '  dsh-game-studio qa audit [--scope workspace|package] [--root DIR] [--json]',
    '  dsh-game-studio qa context <name> --mode spec|category [--scope workspace|package] [--root DIR] [--json]',
    '  dsh-game-studio qa record <static|spec|category> <name> --verdict V [--date YYYY-MM-DD] [--report FILE|-] [--root DIR] [--json]',
    '  dsh-game-studio qa validate [--scope workspace|package] [--root DIR] [--json]',
    '',
    'Workspace scope reads .dsh/skills, .dsh/agents, .dsh/qa and writes history only under .dsh/qa-state.',
    'Package scope reads the installed studio/ tree and is read-only.',
].join('\n');
function defaultPackageRoot() {
    return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}
function parseArgs(argv, valueFlags, switchFlags) {
    const positionals = [];
    const values = new Map();
    const switches = new Set();
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index] ?? '';
        if (!token.startsWith('--')) {
            positionals.push(token);
            continue;
        }
        const equals = token.indexOf('=');
        const name = equals === -1 ? token.slice(2) : token.slice(2, equals);
        if (switchFlags.has(name)) {
            switches.add(name);
            continue;
        }
        if (!valueFlags.has(name))
            throw new QaUsageError(`unknown option --${name}`);
        if (equals !== -1) {
            values.set(name, token.slice(equals + 1));
            continue;
        }
        const next = argv[index + 1];
        if (next === undefined)
            throw new QaUsageError(`--${name} needs a value`);
        values.set(name, next);
        index += 1;
    }
    return { positionals, values, switches };
}
function scopeOf(parsed) {
    const raw = parsed.values.get('scope');
    if (raw === undefined)
        return undefined;
    if (raw !== 'workspace' && raw !== 'package')
        throw new QaUsageError(`--scope must be workspace or package, got ${raw}`);
    return raw;
}
function environmentOf(parsed, options) {
    const cwd = resolve(options.cwd ?? process.cwd());
    const packageRoot = resolve(cwd, options.packageRoot ?? defaultPackageRoot());
    const rootValue = parsed.values.get('root');
    const scope = scopeOf(parsed);
    return resolveQaEnvironment({
        packageRoot,
        root: rootValue === undefined ? cwd : resolve(cwd, rootValue),
        ...(scope === undefined ? {} : { scope }),
    });
}
function writeJson(out, value) {
    out(`${JSON.stringify(value, null, 2)}\n`);
}
/** Execute QA arguments (with or without a leading `qa`) and return an exit code. */
export function runQaCli(argv, options = {}) {
    const args = argv[0] === 'qa' ? argv.slice(1) : argv;
    const out = options.stdout ?? ((text) => { process.stdout.write(text); });
    const err = options.stderr ?? ((text) => { process.stderr.write(text); });
    const [command, ...rest] = args;
    try {
        if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
            out(`${QA_USAGE}\n`);
            return 0;
        }
        if (command === 'static') {
            const parsed = parseArgs(rest, new Set(['scope', 'root']), new Set(['json', 'help']));
            if (parsed.switches.has('help')) {
                out(`${QA_USAGE}\n`);
                return 0;
            }
            if (parsed.positionals.length > 2 || (parsed.positionals.length === 2 && parsed.positionals[0] !== 'agent'))
                throw new QaUsageError('static accepts one skill/agent name, all, or agent <name>');
            const environment = environmentOf(parsed, options);
            if (!loadQaCatalog(environment.assetsDir))
                return 1;
            let target = parsed.positionals[0] ?? 'all';
            if (target === 'agent') {
                const name = parsed.positionals[1];
                if (name === undefined)
                    throw new QaUsageError('static agent needs a role-card name');
                target = `agent:${name}`;
            }
            const report = runQaStatic(environment, target);
            if (parsed.switches.has('json'))
                writeJson(out, report);
            else
                out(formatStaticReport(report));
            return 0;
        }
        if (command === 'audit') {
            const parsed = parseArgs(rest, new Set(['scope', 'root']), new Set(['json', 'help']));
            if (parsed.switches.has('help')) {
                out(`${QA_USAGE}\n`);
                return 0;
            }
            if (parsed.positionals.length > 0)
                throw new QaUsageError('audit takes no positional arguments');
            const report = runQaAudit(environmentOf(parsed, options));
            if (parsed.switches.has('json'))
                writeJson(out, report);
            else
                out(formatAuditReport(report));
            return 0;
        }
        if (command === 'context') {
            const parsed = parseArgs(rest, new Set(['scope', 'root', 'mode']), new Set(['json', 'help']));
            if (parsed.switches.has('help')) {
                out(`${QA_USAGE}\n`);
                return 0;
            }
            if (parsed.positionals.length !== 1)
                throw new QaUsageError('context needs exactly one skill or role-card name');
            const mode = parsed.values.get('mode');
            if (mode !== 'spec' && mode !== 'category')
                throw new QaUsageError('context needs --mode spec or --mode category');
            const name = parsed.positionals[0];
            if (name === undefined)
                throw new QaUsageError('context needs a name');
            const report = buildQaContext(environmentOf(parsed, options), name, mode);
            if (parsed.switches.has('json'))
                writeJson(out, report);
            else
                out(formatContextReport(report));
            return 0;
        }
        if (command === 'record') {
            const parsed = parseArgs(rest, new Set(['scope', 'root', 'verdict', 'date', 'report']), new Set(['json', 'help']));
            if (parsed.switches.has('help')) {
                out(`${QA_USAGE}\n`);
                return 0;
            }
            if (parsed.positionals.length !== 2)
                throw new QaUsageError('record needs a dimension and a name');
            const dimension = parsed.positionals[0];
            const name = parsed.positionals[1];
            if (dimension !== 'static' && dimension !== 'spec' && dimension !== 'category')
                throw new QaUsageError('record dimension must be static, spec, or category');
            if (name === undefined)
                throw new QaUsageError('record needs a name');
            const verdict = parsed.values.get('verdict');
            if (verdict === undefined)
                throw new QaUsageError('record needs --verdict');
            let report;
            const reportOption = parsed.values.get('report');
            if (reportOption === '-')
                report = options.stdin === undefined ? readFileSync(0, 'utf8') : options.stdin();
            else if (reportOption !== undefined)
                report = readFileSync(resolve(options.cwd ?? process.cwd(), reportOption), 'utf8');
            const environment = environmentOf(parsed, options);
            const result = recordQaResult(environment, {
                dimension: dimension, name, verdict,
                ...(parsed.values.get('date') === undefined ? {} : { date: parsed.values.get('date') }),
                ...(report === undefined ? {} : { report }),
                ...(options.now === undefined ? {} : { now: options.now }),
            });
            if (parsed.switches.has('json'))
                writeJson(out, result);
            else
                out(formatRecordResult(result));
            return 0;
        }
        if (command === 'validate') {
            const parsed = parseArgs(rest, new Set(['scope', 'root']), new Set(['json', 'help']));
            if (parsed.switches.has('help')) {
                out(`${QA_USAGE}\n`);
                return 0;
            }
            if (parsed.positionals.length > 0)
                throw new QaUsageError('validate takes no positional arguments');
            const report = validateQaAssets(environmentOf(parsed, options));
            if (parsed.switches.has('json'))
                writeJson(out, report);
            else
                out(formatValidationReport(report));
            return report.valid ? 0 : 1;
        }
        throw new QaUsageError(`unknown QA command: ${command}`);
    }
    catch (error) {
        if (error instanceof QaUsageError) {
            err(`qa: ${error.message}\nRun \`dsh-game-studio qa --help\` for usage.\n`);
            return 2;
        }
        err(`qa: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
//# sourceMappingURL=cli.js.map