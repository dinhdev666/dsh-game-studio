#!/usr/bin/env node
/**
 * Command-line interface for DSH Game Studio.
 *
 * Commands:
 *   init [--target DIR] [--dry-run] [--refresh] [--json]
 *   status [--target DIR] [--json]
 *   config resolve [--keys a,b] [--root DIR] [SYSTEM]
 *   config get PATH [--root DIR]
 *   config resolve-code-root [--root DIR]
 *   config resolve-test-root [--root DIR]
 *   config rigor [--root DIR]
 *   qa static|audit|context|record|validate ...
 */
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageRootFrom, packageVersionFrom, STUDIO_ID } from './paths.js';
import { loadStudioConfig, renderResolvedConfig, resolveSetting, rigorLevel, } from './config/studio-config.js';
import { formatRootResolution, loadEngineRows, resolveCodeRoot, resolveTestRoot, } from './config/engine.js';
import { initializeWorkspace, studioStatus } from './workspace/init.js';
import { runQaCli } from './qa/index.js';
function parseArguments(argv, valueFlags, switchFlags) {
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
            throw new UsageError(`unknown option --${name}`);
        if (equals !== -1) {
            values.set(name, token.slice(equals + 1));
            continue;
        }
        const next = argv[index + 1];
        if (next === undefined)
            throw new UsageError(`--${name} needs a value`);
        values.set(name, next);
        index += 1;
    }
    return { positionals, values, switches };
}
class UsageError extends Error {
}
function usage() {
    return [
        'DSH Game Studio',
        '',
        'Usage:',
        '  dsh-game-studio init [--target DIR] [--dry-run] [--refresh] [--json]',
        '  dsh-game-studio status [--target DIR] [--json]',
        '  dsh-game-studio config resolve [--keys a,b] [--root DIR] [SYSTEM]',
        '  dsh-game-studio config get PATH [--root DIR]',
        '  dsh-game-studio config resolve-code-root [--root DIR]',
        '  dsh-game-studio config resolve-test-root [--root DIR]',
        '  dsh-game-studio config rigor [--root DIR]',
        '  dsh-game-studio qa static [name|all|agent name] [--scope workspace|package] [--json]',
        '  dsh-game-studio qa audit [--scope workspace|package] [--json]',
        '  dsh-game-studio qa context <name> --mode spec|category [--scope workspace|package] [--json]',
        '  dsh-game-studio qa record <spec|category|static> <name> --verdict <value> --report <file|-> [--date YYYY-MM-DD]',
        '  dsh-game-studio qa validate [--json]',
        '',
        'init copies the studio runtime into <target>/.dsh and adds project.yaml only when missing.',
        'Existing files are preserved unless --refresh is given.',
    ].join('\n');
}
function rootOf(parsed) {
    return resolve(parsed.values.get('root') ?? parsed.values.get('target') ?? process.cwd());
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
    const parsed = parseArguments(argv, new Set(['target']), new Set(['dry-run', 'refresh', 'json']));
    const target = resolve(parsed.values.get('target') ?? '.');
    const result = initializeWorkspace({
        target,
        packageRoot,
        dryRun: parsed.switches.has('dry-run'),
        refresh: parsed.switches.has('refresh'),
    });
    if (parsed.switches.has('json')) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return 0;
    }
    const action = result.dryRun ? 'Would initialize' : result.alreadyInitialized ? 'Checked' : 'Initialized';
    process.stdout.write(`${action} DSH Game Studio ${result.version} in ${result.target}\n`);
    process.stdout.write(`Files ${result.dryRun ? 'to write' : 'written'}: ${result.copied.length}; preserved: ${result.skippedExisting.length}\n`);
    if (result.dryRun)
        process.stdout.write('Dry run only: no files were changed.\n');
    else
        process.stdout.write('Next: open a new DSH session in this workspace and run /start.\n');
    return 0;
}
function runStatus(argv) {
    const parsed = parseArguments(argv, new Set(['target']), new Set(['json']));
    const status = studioStatus(resolve(parsed.values.get('target') ?? '.'));
    if (parsed.switches.has('json')) {
        process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
        return 0;
    }
    process.stdout.write(`DSH Game Studio: ${status.initialized ? `initialized (${status.version ?? 'unknown'})` : 'not initialized'}\n`);
    process.stdout.write(`Stage: ${status.stage}\nRigor: ${status.rigor}\nInstalled skills: ${status.skillsInstalled}\n`);
    return 0;
}
function runConfig(argv) {
    const [subcommand, ...rest] = argv;
    if (subcommand === 'resolve') {
        const keys = [];
        const positionals = [];
        let root = process.cwd();
        for (let index = 0; index < rest.length; index += 1) {
            const token = rest[index] ?? '';
            if (token === '--keys') {
                const value = rest[index + 1];
                if (value === undefined)
                    throw new UsageError('--keys needs a comma-separated value');
                keys.push(...value.split(',').filter((key) => key.length > 0));
                index += 1;
            }
            else if (token.startsWith('--keys=')) {
                keys.push(...token.slice('--keys='.length).split(',').filter((key) => key.length > 0));
            }
            else if (token === '--root' || token === '--target') {
                const value = rest[index + 1];
                if (value === undefined)
                    throw new UsageError(`${token} needs a directory`);
                root = resolve(value);
                index += 1;
            }
            else if (token.startsWith('--root=')) {
                root = resolve(token.slice('--root='.length));
            }
            else if (token.startsWith('--')) {
                throw new UsageError(`unknown option ${token}`);
            }
            else
                positionals.push(token);
        }
        const config = loadStudioConfig(root);
        const system = positionals[0];
        process.stdout.write(renderResolvedConfig(config, {
            ...(keys.length === 0 ? {} : { keys }),
            ...(system === undefined || system.length === 0 ? {} : { system }),
        }));
        return 0;
    }
    if (subcommand === 'get') {
        const parsed = parseArguments(rest, new Set(['root', 'target']), new Set());
        const path = parsed.positionals[0];
        if (path === undefined)
            throw new UsageError('config get needs a dotted setting path');
        const setting = resolveSetting(loadStudioConfig(rootOf(parsed)), path);
        process.stdout.write(`${setting.value}\n`);
        return 0;
    }
    if (subcommand === 'resolve-code-root') {
        const parsed = parseArguments(rest, new Set(['root', 'target']), new Set());
        const config = loadStudioConfig(rootOf(parsed));
        process.stdout.write(`${formatRootResolution(resolveCodeRoot(config, loadEngineRows()))}\n`);
        return 0;
    }
    if (subcommand === 'resolve-test-root') {
        const parsed = parseArguments(rest, new Set(['root', 'target']), new Set());
        const config = loadStudioConfig(rootOf(parsed));
        process.stdout.write(`${formatRootResolution(resolveTestRoot(config, loadEngineRows()))}\n`);
        return 0;
    }
    if (subcommand === 'rigor') {
        const parsed = parseArguments(rest, new Set(['root', 'target']), new Set());
        process.stdout.write(`${rigorLevel(loadStudioConfig(rootOf(parsed)))}\n`);
        return 0;
    }
    throw new UsageError(`unknown config subcommand: ${subcommand ?? '(missing)'}`);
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
        if (command === 'config')
            return runConfig(rest);
        if (command === 'qa')
            return runQaCli(rest, { packageRoot });
        throw new UsageError(`unknown command: ${command}`);
    }
    catch (error) {
        if (error instanceof UsageError) {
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