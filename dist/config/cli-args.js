/**
 * Shared argument parser for the root and QA command-line adapters.
 *
 * Options may be written as `--name value` or `--name=value`. A separate
 * value that looks like another long option is rejected, while an explicit
 * `--name=--value` remains available for unusual paths. `--` ends option
 * parsing so positional values may begin with dashes.
 */
export class CliUsageError extends Error {
}
/** Parse argv for one command, rejecting unknown flags and missing values. */
export function parseCliArguments(argv, valueFlags, switchFlags, optionalValueFlags = new Set()) {
    const positionals = [];
    const values = new Map();
    const switches = new Set();
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index] ?? '';
        if (token === '--') {
            positionals.push(...argv.slice(index + 1));
            break;
        }
        if (!token.startsWith('--')) {
            positionals.push(token);
            continue;
        }
        const equals = token.indexOf('=');
        const name = equals === -1 ? token.slice(2) : token.slice(2, equals);
        if (switchFlags.has(name)) {
            if (equals !== -1)
                throw new CliUsageError(`--${name} does not take a value`);
            switches.add(name);
            continue;
        }
        if (optionalValueFlags.has(name)) {
            if (equals !== -1) {
                const value = token.slice(equals + 1);
                if (value.length === 0)
                    throw new CliUsageError(`--${name} needs a non-empty value`);
                values.set(name, value);
                continue;
            }
            const next = argv[index + 1];
            if (next !== undefined && !next.startsWith('--')) {
                values.set(name, next);
                index += 1;
            }
            else
                values.set(name, '');
            continue;
        }
        if (!valueFlags.has(name))
            throw new CliUsageError(`unknown option --${name}`);
        if (!valueFlags.has(name))
            throw new CliUsageError(`unknown option --${name}`);
        if (equals !== -1) {
            const value = token.slice(equals + 1);
            if (value.length === 0)
                throw new CliUsageError(`--${name} needs a non-empty value`);
            values.set(name, value);
            continue;
        }
        const next = argv[index + 1];
        if (next === undefined || next.startsWith('--'))
            throw new CliUsageError(`--${name} needs a value`);
        values.set(name, next);
        index += 1;
    }
    return { positionals, values, switches };
}
//# sourceMappingURL=cli-args.js.map