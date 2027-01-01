/** CLI adapter for native game verification and provenance commands. */
import { resolve } from 'node:path';
import { CliUsageError, parseCliArguments } from '../config/cli-args.js';
import { checkGameDirectory } from './check.js';
import { writeGameProvenance } from './provenance.js';
const GAME_USAGE = [
    'DSH Game Studio game verification',
    '',
    'Usage:',
    '  dsh-game-studio game check [DIR] [--strict] [--json]',
    '  dsh-game-studio game provenance [DIR] [--write] [--json]',
    '',
    'check validates a browser-game directory offline: entry point, local assets, external',
    'dependencies, ad SDK rules, self-test hook, game.json and tuning.json.',
    'provenance computes sha256 hashes; with --write it updates provenance.json atomically.',
].join('\n');
function emit(text, out) {
    out(text);
}
export function runGameCli(argv, options = {}) {
    const out = options.stdout ?? ((text) => { process.stdout.write(text); });
    const err = options.stderr ?? ((text) => { process.stderr.write(text); });
    const [command, ...rest] = argv;
    try {
        if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
            emit(`${GAME_USAGE}\n`, out);
            return 0;
        }
        if (command === 'check') {
            const parsed = parseCliArguments(rest, new Set(), new Set(['strict', 'json', 'help']));
            if (parsed.switches.has('help')) {
                emit(`${GAME_USAGE}\n`, out);
                return 0;
            }
            if (parsed.positionals.length > 1)
                throw new CliUsageError('game check accepts at most one directory');
            const target = resolve(options.cwd ?? process.cwd(), parsed.positionals[0] ?? '.');
            const report = checkGameDirectory(target, { strict: parsed.switches.has('strict') });
            if (parsed.switches.has('json'))
                emit(`${JSON.stringify(report, null, 2)}\n`, out);
            else {
                const errors = report.issues.filter((issue) => issue.severity === 'error').length;
                const warnings = report.issues.length - errors;
                emit(`Game check: ${report.ok ? 'OK' : 'FAIL'} (${report.target})\nChecked ${report.checkedFiles} files; ${errors} errors, ${warnings} warnings\n`, out);
                for (const issue of report.issues)
                    emit(`  ${issue.severity} ${issue.code} ${issue.path}: ${issue.message}\n`, out);
            }
            return report.ok ? 0 : 1;
        }
        if (command === 'provenance') {
            const parsed = parseCliArguments(rest, new Set(), new Set(['write', 'json', 'help']));
            if (parsed.switches.has('help')) {
                emit(`${GAME_USAGE}\n`, out);
                return 0;
            }
            if (parsed.positionals.length > 1)
                throw new CliUsageError('game provenance accepts at most one directory');
            const target = resolve(options.cwd ?? process.cwd(), parsed.positionals[0] ?? '.');
            const report = writeGameProvenance(target, { write: parsed.switches.has('write') });
            if (parsed.switches.has('json'))
                emit(`${JSON.stringify(report, null, 2)}\n`, out);
            else {
                emit(`Game provenance: ${report.ok ? 'OK' : 'FAIL'} (${report.file})\nFiles: ${report.files.length}\n`, out);
                for (const issue of report.issues)
                    emit(`  ${issue.severity} ${issue.code} ${issue.path}: ${issue.message}\n`, out);
            }
            return report.ok ? 0 : 1;
        }
        throw new CliUsageError(`unknown game subcommand: ${command}`);
    }
    catch (error) {
        if (error instanceof CliUsageError) {
            err(`game: ${error.message}\nRun \`dsh-game-studio game --help\` for usage.\n`);
            return 2;
        }
        err(`game: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
//# sourceMappingURL=cli.js.map