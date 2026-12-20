/**
 * Shared argument parser for the root and QA command-line adapters.
 *
 * Options may be written as `--name value` or `--name=value`. A separate
 * value that looks like another long option is rejected, while an explicit
 * `--name=--value` remains available for unusual paths. `--` ends option
 * parsing so positional values may begin with dashes.
 */

export class CliUsageError extends Error {}

export interface ParsedCliArguments {
  readonly positionals: string[]
  readonly values: Map<string, string>
  readonly switches: Set<string>
}

/** Parse argv for one command, rejecting unknown flags and missing values. */
export function parseCliArguments(
  argv: readonly string[],
  valueFlags: ReadonlySet<string>,
  switchFlags: ReadonlySet<string>,
): ParsedCliArguments {
  const positionals: string[] = []
  const values = new Map<string, string>()
  const switches = new Set<string>()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? ''
    if (token === '--') {
      positionals.push(...argv.slice(index + 1))
      break
    }
    if (!token.startsWith('--')) {
      positionals.push(token)
      continue
    }
    const equals = token.indexOf('=')
    const name = equals === -1 ? token.slice(2) : token.slice(2, equals)
    if (switchFlags.has(name)) {
      if (equals !== -1) throw new CliUsageError(`--${name} does not take a value`)
      switches.add(name)
      continue
    }
    if (!valueFlags.has(name)) throw new CliUsageError(`unknown option --${name}`)
    if (equals !== -1) {
      values.set(name, token.slice(equals + 1))
      continue
    }
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) throw new CliUsageError(`--${name} needs a value`)
    values.set(name, next)
    index += 1
  }
  return { positionals, values, switches }
}
