#!/usr/bin/env node
/**
 * Command-line interface for DSH Game Studio.
 *
 * Commands:
 *   init [--target DIR] [--dry-run] [--refresh] [--json]
 *   status [--target DIR] [--json]
 *   doctor|verify [--target DIR] [--json]
 *   config resolve [--keys a,b] [--root DIR] [--json] [SYSTEM]
 *   config get PATH [--root DIR] [--json]
 *   config validate [--root DIR] [--json]
 *   config explain PATH [--root DIR] [--json]
 *   config resolve-code-root [--root DIR] [--json]
 *   config resolve-test-root [--root DIR] [--json]
 *   config rigor [--root DIR] [--json]
 *   qa static|audit|context|record|validate ...
 */
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageRootFrom, packageVersionFrom, STUDIO_ID } from './paths.js';
import { configJsonSchema, explainSetting, loadStudioConfig, resolveConfigJson, resolveSetting, rigorLevel, unknownConfigKeys, validateStudioConfig, } from './config/studio-config.js';
import { formatRootResolution, loadEngineRows, resolveCodeRoot, resolveTestRoot, } from './config/engine.js';
import { CliUsageError, parseCliArguments } from './config/cli-args.js';
import { doctorWorkspace, initializeWorkspace, studioStatus } from './workspace/init.js';
import { runQaCli } from './qa/index.js';
import { runGameCli } from './game/cli.js';
import { formatGuardAuditSummary, summarizeGuardAudit } from './hooks/guard-audit.js';
function usage() {
    return [
        'DSH Game Studio',
        '',
        'Usage:',
        '  dsh-game-studio init [--target DIR] [--dry-run] [--refresh] [--backup [DIR]] [--json]',
        '  dsh-game-studio status [--target DIR] [--json]',
        '  dsh-game-studio doctor|verify [--target DIR] [--json]',
        '  dsh-game-studio config resolve [--keys a,b] [--root DIR] [--json] [SYSTEM]',
        '  dsh-game-studio config get PATH [--root DIR] [--json]',
        '  dsh-game-studio config validate [--root DIR] [--json]',
        '  dsh-game-studio config explain PATH [--root DIR] [--json]',
        '  dsh-game-studio config resolve-code-root [--root DIR] [--json]',
        '  dsh-game-studio config resolve-test-root [--root DIR] [--json]',
        '  dsh-game-studio config rigor [--root DIR] [--json]',
        '  dsh-game-studio config schema [--json]',
        '  dsh-game-studio qa static [name|all|agent name] [--scope workspace|package] [--json]',
        '  dsh-game-studio qa audit [--scope workspace|package] [--json]',
        '  dsh-game-studio qa context <name> --mode spec|category [--scope workspace|package] [--json]',
        '  dsh-game-studio qa record <static|spec|category> <name> --verdict <value> [--report <file|->] [--date YYYY-MM-DD] [--allow-missing] [--root DIR]',
        '  dsh-game-studio qa compare --baseline FILE [--scope workspace|package] [--root DIR] [--json]',
        '  dsh-game-studio qa validate [--json]',
        '  dsh-game-studio qa triggers [--json]',
        '  dsh-game-studio game check [DIR] [--strict] [--json]',
        '  dsh-game-studio game provenance [DIR] [--write] [--json]',
        '  dsh-game-studio audit summary [--root DIR] [--limit N] [--json]',
        '',
        'init copies the studio runtime into <target>/.dsh and adds project.yaml only when missing.',
        'Existing files are preserved unless --refresh is given.',
        'doctor verifies installed managed files against the packaged manifest without writing.',
    ].join('\n');
}
function rootOf(parsed) {
    return resolve(parsed.values.get('root') ?? parsed.values.get('target') ?? process.cwd());
}
function noPositionals(parsed, command) {
    if (parsed.positionals.length > 0) {
        throw new CliUsageError(`${command} takes no positional arguments (unexpected: ${parsed.positionals.join(' ')})`);
    }
}
function writeJson(value) {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
function studioVersion(packageRoot) {
    const packaged = packageVersionFrom(packageRoot);
    if (packaged !== undefined && packaged.length > 0)
        return packaged;
    // The project-local launcher runs the copied runtime from `<project>/.dsh/runtime/`.
    // That copy deliberately has no package.json, so its sibling marker supplies
    // the version written by initialization.
    try {
        const marker = JSON.parse(readFileSync(resolve(packageRoot, 'game-studio.json'), 'utf8'));
        if (marker.name === STUDIO_ID && typeof marker.version === 'string' && marker.version.length > 0)
            return marker.version;
    }
    catch {
        // Fall through to the unknown-version result.
    }
    return 'unknown';
}
function runInit(argv, packageRoot) {
    const parsed = parseCliArguments(argv, new Set(['target']), new Set(['dry-run', 'refresh', 'json']), new Set(['backup']));
    noPositionals(parsed, 'init');
    const target = resolve(parsed.values.get('target') ?? '.');
    const backupRaw = parsed.values.get('backup');
    const backup = backupRaw === undefined
        ? undefined
        : backupRaw.length === 0 ? true : resolve(backupRaw);
    if (backup !== undefined && !parsed.switches.has('refresh')) {
        throw new CliUsageError('--backup requires --refresh');
    }
    const result = initializeWorkspace({
        target,
        packageRoot,
        dryRun: parsed.switches.has('dry-run'),
        refresh: parsed.switches.has('refresh'),
        ...(backup === undefined ? {} : { backup }),
    });
    if (parsed.switches.has('json')) {
        writeJson(result);
        return 0;
    }
    const action = result.dryRun ? 'Would initialize' : result.alreadyInitialized ? 'Checked' : 'Initialized';
    process.stdout.write(`${action} DSH Game Studio ${result.version} in ${result.target}\n`);
    process.stdout.write(`Files ${result.dryRun ? 'to write' : 'written'}: ${result.copied.length}; preserved: ${result.skippedExisting.length}\n`);
    if (result.backup !== undefined) {
        process.stdout.write(`Backup ${result.dryRun ? 'would be written to' : 'written to'}: ${result.backup}\n`);
    }
    if (result.dryRun)
        process.stdout.write('Dry run only: no files were changed.\n');
    else
        process.stdout.write('Next: open a new DSH session in this workspace and run /start.\n');
    return 0;
}
function runStatus(argv) {
    const parsed = parseCliArguments(argv, new Set(['target']), new Set(['json']));
    noPositionals(parsed, 'status');
    const status = studioStatus(resolve(parsed.values.get('target') ?? '.'));
    if (parsed.switches.has('json')) {
        writeJson(status);
        return 0;
    }
    process.stdout.write(`DSH Game Studio: ${status.initialized ? `initialized (${status.version ?? 'unknown'})` : 'not initialized'}\n`);
    process.stdout.write(`Stage: ${status.stage}\nRigor: ${status.rigor}\nInstalled skills: ${status.skillsInstalled}\n`);
    return 0;
}
function runConfig(argv) {
    const [subcommand, ...rest] = argv;
    if (subcommand === 'resolve') {
        const parsed = parseCliArguments(rest, new Set(['keys', 'root', 'target']), new Set(['json']));
        if (parsed.positionals.length > 1)
            throw new CliUsageError('config resolve accepts at most one SYSTEM argument');
        const rawKeys = parsed.values.get('keys');
        const keys = rawKeys === undefined ? [] : rawKeys.split(',').map((key) => key.trim()).filter((key) => key.length > 0);
        const unknown = unknownConfigKeys(keys);
        if (unknown.length > 0)
            throw new CliUsageError(`unknown config key${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}`);
        const config = loadStudioConfig(rootOf(parsed));
        const system = parsed.positionals[0];
        const options = {
            ...(keys.length === 0 ? {} : { keys }),
            ...(system === undefined || system.length === 0 ? {} : { system }),
        };
        if (parsed.switches.has('json'))
            writeJson(resolveConfigJson(config, options));
        else
            process.stdout.write(resolveConfigJson(config, options).output);
        return 0;
    }
    if (subcommand === 'get') {
        const parsed = parseCliArguments(rest, new Set(['root', 'target']), new Set(['json']));
        const path = parsed.positionals[0];
        if (path === undefined)
            throw new CliUsageError('config get needs a dotted setting path');
        if (parsed.positionals.length !== 1)
            throw new CliUsageError('config get accepts exactly one dotted setting path');
        const setting = resolveSetting(loadStudioConfig(rootOf(parsed)), path);
        if (parsed.switches.has('json'))
            writeJson({ path, ...setting });
        else
            process.stdout.write(`${setting.value}\n`);
        return 0;
    }
    if (subcommand === 'validate') {
        const parsed = parseCliArguments(rest, new Set(['root', 'target']), new Set(['json']));
        noPositionals(parsed, 'config validate');
        const report = validateStudioConfig(loadStudioConfig(rootOf(parsed)));
        if (parsed.switches.has('json'))
            writeJson(report);
        else {
            process.stdout.write(`Configuration validation: ${report.valid ? 'valid' : 'invalid'} (${report.root})\n`);
            for (const diagnostic of report.diagnostics) {
                process.stdout.write(`${diagnostic.file}${diagnostic.line === undefined ? '' : `:${diagnostic.line}`}: ${diagnostic.code}: ${diagnostic.message}\n`);
            }
            if (report.diagnostics.length === 0)
                process.stdout.write('No diagnostics.\n');
        }
        return report.valid ? 0 : 1;
    }
    if (subcommand === 'explain') {
        const parsed = parseCliArguments(rest, new Set(['root', 'target']), new Set(['json']));
        const path = parsed.positionals[0];
        if (path === undefined)
            throw new CliUsageError('config explain needs a dotted setting path');
        if (parsed.positionals.length !== 1)
            throw new CliUsageError('config explain accepts exactly one dotted setting path');
        const explained = explainSetting(loadStudioConfig(rootOf(parsed)), path);
        if (parsed.switches.has('json'))
            writeJson(explained);
        else {
            process.stdout.write(`${explained.path}: ${explained.value.length > 0 ? explained.value : 'unset'} (${explained.source})\n`);
            for (const candidate of explained.candidates) {
                const value = candidate.present ? candidate.value ?? '(empty)' : '(absent)';
                const state = candidate.winner ? 'winner' : candidate.valid ? 'eligible' : candidate.detail ?? 'ignored';
                process.stdout.write(`  ${candidate.source}: ${value} [${state}]\n`);
            }
        }
        return 0;
    }
    if (subcommand === 'resolve-code-root') {
        const parsed = parseCliArguments(rest, new Set(['root', 'target']), new Set(['json']));
        noPositionals(parsed, 'config resolve-code-root');
        const config = loadStudioConfig(rootOf(parsed));
        const resolution = resolveCodeRoot(config, loadEngineRows());
        if (parsed.switches.has('json'))
            writeJson(resolution);
        else
            process.stdout.write(`${formatRootResolution(resolution)}\n`);
        return 0;
    }
    if (subcommand === 'resolve-test-root') {
        const parsed = parseCliArguments(rest, new Set(['root', 'target']), new Set(['json']));
        noPositionals(parsed, 'config resolve-test-root');
        const config = loadStudioConfig(rootOf(parsed));
        const resolution = resolveTestRoot(config, loadEngineRows());
        if (parsed.switches.has('json'))
            writeJson(resolution);
        else
            process.stdout.write(`${formatRootResolution(resolution)}\n`);
        return 0;
    }
    if (subcommand === 'rigor') {
        const parsed = parseCliArguments(rest, new Set(['root', 'target']), new Set(['json']));
        noPositionals(parsed, 'config rigor');
        const config = loadStudioConfig(rootOf(parsed));
        if (parsed.switches.has('json'))
            writeJson({ path: 'modes.rigor', ...resolveSetting(config, 'modes.rigor') });
        else
            process.stdout.write(`${rigorLevel(config)}\n`);
        return 0;
    }
    if (subcommand === 'schema') {
        const parsed = parseCliArguments(rest, new Set(), new Set(['json']));
        noPositionals(parsed, 'config schema');
        writeJson(configJsonSchema());
        return 0;
    }
    throw new CliUsageError(`unknown config subcommand: ${subcommand ?? '(missing)'}`);
}
function runDoctor(argv, packageRoot) {
    const parsed = parseCliArguments(argv, new Set(['target']), new Set(['json']));
    noPositionals(parsed, 'doctor');
    const report = doctorWorkspace({ target: resolve(parsed.values.get('target') ?? '.'), packageRoot });
    if (parsed.switches.has('json'))
        writeJson(report);
    else {
        process.stdout.write(`Workspace integrity: ${report.status} (${report.target})\n`);
        process.stdout.write(`Checked ${report.checked} managed files: ${report.missing.length} missing, ${report.modified.length} modified, ${report.obsolete.length} obsolete\n`);
        for (const issue of [...report.errors, ...report.warnings]) {
            process.stdout.write(`  ${issue.path}: ${issue.reason}\n`);
        }
        for (const suggestion of report.suggestions)
            process.stdout.write(`Hint: ${suggestion}\n`);
    }
    return report.status === 'failures' ? 1 : 0;
}
function runAudit(argv) {
    const [subcommand, ...rest] = argv;
    if (subcommand !== 'summary')
        throw new CliUsageError(`unknown audit subcommand: ${subcommand ?? '(missing)'}`);
    const parsed = parseCliArguments(rest, new Set(['root', 'limit']), new Set(['json']));
    noPositionals(parsed, 'audit summary');
    const limitRaw = parsed.values.get('limit');
    let limit = 10;
    if (limitRaw !== undefined) {
        if (!/^\d+$/u.test(limitRaw))
            throw new CliUsageError(`--limit must be a non-negative integer, got ${limitRaw}`);
        limit = Number(limitRaw);
        if (!Number.isSafeInteger(limit) || limit > 1000)
            throw new CliUsageError('--limit must be between 0 and 1000');
    }
    const root = resolve(parsed.values.get('root') ?? '.');
    const report = summarizeGuardAudit(root, { limit });
    if (parsed.switches.has('json'))
        writeJson(report);
    else
        process.stdout.write(formatGuardAuditSummary(report));
    return 0;
}
/** Execute the CLI and return its process exit code. */
export function runCli(argv, options = {}) {
    const packageRoot = options.packageRoot ?? packageRootFrom(import.meta.url);
    const [command, ...rest] = argv;
    try {
        if (command === '--help' || command === '-h' || command === 'help' || command === undefined) {
            process.stdout.write(`${usage()}\n`);
            return 0;
        }
        if (command === '--version' || command === '-v') {
            process.stdout.write(`${studioVersion(packageRoot)}\n`);
            return 0;
        }
        if (command === 'init')
            return runInit(rest, packageRoot);
        if (command === 'status')
            return runStatus(rest);
        if (command === 'doctor' || command === 'verify')
            return runDoctor(rest, packageRoot);
        if (command === 'config')
            return runConfig(rest);
        if (command === 'qa')
            return runQaCli(rest, { packageRoot });
        if (command === 'game')
            return runGameCli(rest);
        if (command === 'audit')
            return runAudit(rest);
        throw new CliUsageError(`unknown command: ${command}`);
    }
    catch (error) {
        if (error instanceof CliUsageError) {
            process.stderr.write(`dsh-game-studio: ${error.message}\nRun \`dsh-game-studio --help\` for usage.\n`);
            return 2;
        }
        process.stderr.write(`dsh-game-studio: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
function isEntrypoint() {
    const invokedPath = process.argv[1];
    if (invokedPath === undefined)
        return false;
    // The project-local launcher imports the copied runtime/cli.js under its own name.
    if (/game-studio\.mjs$/u.test(invokedPath))
        return true;
    try {
        return realpathSync(invokedPath) === realpathSync(fileURLToPath(import.meta.url));
    }
    catch {
        return false;
    }
}
if (isEntrypoint()) {
    process.exitCode = runCli(process.argv.slice(2));
}
//# sourceMappingURL=cli.js.map