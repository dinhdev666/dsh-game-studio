/**
 * Conservative git safety checks for shell tool calls.
 *
 * The parser reads shell quoting, command chains, common prefixes, `cd`
 * changes, and simple shell wrappers. Anything it cannot establish statically
 * is allowed: the guard blocks only the two high-signal actions below.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { canonicalPath, canonicalTarget, relativeWithin } from './workspace.js';
const REDIRECT_OPERATORS = ['&>>', '<<<', '<<-', '>>', '<<', '<>', '<&', '>&', '>|', '&>', '>', '<'];
function redirectOperatorAt(input, index) {
    const rest = input.slice(index);
    for (const operator of REDIRECT_OPERATORS) {
        if (rest.startsWith(operator))
            return operator;
    }
    return undefined;
}
function readHeredocDelimiter(input, start) {
    let index = start;
    while (input[index] === ' ' || input[index] === '\t')
        index += 1;
    let delimiter = '';
    const first = input[index];
    if (first === "'" || first === '"') {
        index += 1;
        while (index < input.length && input[index] !== first) {
            const char = input[index] ?? '';
            if (first === '"' && char === '\\' && index + 1 < input.length) {
                delimiter += input[index + 1] ?? '';
                index += 2;
                continue;
            }
            delimiter += char;
            index += 1;
        }
        if (input[index] === first)
            index += 1;
        return { delimiter, end: index };
    }
    while (index < input.length) {
        const char = input[index] ?? '';
        if (/[\s;&|()<>]/.test(char))
            break;
        if (char === '\\' && index + 1 < input.length) {
            delimiter += input[index + 1] ?? '';
            index += 2;
            continue;
        }
        if (char === "'" || char === '"')
            break;
        delimiter += char;
        index += 1;
    }
    return { delimiter, end: index };
}
function readCommandSubstitution(input, open) {
    const start = open + 1;
    let depth = 1;
    let index = start;
    let quote;
    while (index < input.length) {
        const char = input[index] ?? '';
        if (quote === "'") {
            if (char === "'")
                quote = undefined;
            index += 1;
            continue;
        }
        if (quote === '"') {
            if (char === '\\') {
                index += 2;
                continue;
            }
            if (char === '"')
                quote = undefined;
            index += 1;
            continue;
        }
        if (char === '\\') {
            index += 2;
            continue;
        }
        if (char === "'" || char === '"') {
            quote = char;
            index += 1;
            continue;
        }
        if (char === '`') {
            const nested = readBacktickSubstitution(input, index);
            index = nested.end;
            continue;
        }
        if (char === '#' && (index === start || /[\s;|&()<>]/u.test(input[index - 1] ?? ''))) {
            while (index < input.length && input[index] !== '\n')
                index += 1;
            continue;
        }
        if (char === '(') {
            depth += 1;
            index += 1;
            continue;
        }
        if (char === ')') {
            depth -= 1;
            if (depth === 0)
                return { script: input.slice(start, index), end: index + 1 };
            index += 1;
            continue;
        }
        index += 1;
    }
    // Fail closed: an unterminated substitution still reaches analysis as text.
    return { script: input.slice(start), end: input.length };
}
function readBacktickSubstitution(input, open) {
    let index = open + 1;
    let script = '';
    while (index < input.length) {
        const char = input[index] ?? '';
        if (char === '\\') {
            const next = input[index + 1];
            if (next === undefined) {
                script += char;
                index += 1;
                continue;
            }
            if (next === '`' || next === '\\' || next === '$') {
                script += next;
                index += 2;
                continue;
            }
            if (next === '\n') {
                index += 2;
                continue;
            }
            script += char;
            index += 1;
            continue;
        }
        if (char === '`')
            return { script, end: index + 1 };
        script += char;
        index += 1;
    }
    return { script, end: input.length };
}
function readAnsiCQuoted(input, quoteIndex) {
    let value = '';
    let index = quoteIndex + 2;
    while (index < input.length) {
        const char = input[index] ?? '';
        if (char === "'")
            return { value, end: index + 1 };
        if (char !== '\\') {
            value += char;
            index += 1;
            continue;
        }
        const code = input[index + 1];
        if (code === undefined) {
            index += 1;
            break;
        }
        const simple = {
            a: '\u0007', b: '\b', e: '\u001b', E: '\u001b', f: '\f', n: '\n',
            r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?',
        };
        if (simple[code] !== undefined) {
            value += simple[code];
            index += 2;
            continue;
        }
        if (code === 'x' || code === 'u' || code === 'U') {
            const width = code === 'x' ? 2 : code === 'u' ? 4 : 8;
            const pattern = new RegExp(`^[0-9a-fA-F]{1,${width}}`, 'u');
            const digits = input.slice(index + 2, index + 2 + width).match(pattern)?.[0];
            if (digits !== undefined && digits.length > 0) {
                const point = Number.parseInt(digits, 16);
                if (Number.isFinite(point) && point <= 0x10ffff)
                    value += String.fromCodePoint(point);
                index += 2 + digits.length;
                continue;
            }
            value += code;
            index += 2;
            continue;
        }
        if (code === 'c' && input[index + 2] !== undefined) {
            value += String.fromCharCode(input[index + 2].toUpperCase().charCodeAt(0) & 0x1f);
            index += 3;
            continue;
        }
        if (/^[0-7]$/u.test(code)) {
            const digits = input.slice(index + 1, index + 4).match(/^[0-7]{1,3}/u)?.[0] ?? code;
            value += String.fromCharCode(Number.parseInt(digits, 8) & 0xff);
            index += 1 + digits.length;
            continue;
        }
        value += code;
        index += 2;
    }
    return { value, end: input.length };
}
function isPosixShellName(name) {
    return ['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash'].includes(name);
}
function shellReadsHeredocScript(args) {
    const optionWithValue = new Set(['-o', '+o', '-O', '+O', '--rcfile', '--init-file']);
    for (let index = 0; index < args.length; index += 1) {
        const token = args[index];
        if (token === undefined)
            break;
        if (token.dynamic)
            return false;
        const value = token.value;
        if (value === '--')
            return args.slice(index + 1).length === 0;
        if (value === '--command')
            return false;
        if (optionWithValue.has(value)) {
            index += 1;
            continue;
        }
        if (value === '-')
            continue;
        if (value.startsWith('-') || value.startsWith('+')) {
            const flags = value.slice(1);
            let consumesNext = false;
            for (let offset = 0; offset < flags.length; offset += 1) {
                const flag = flags[offset] ?? '';
                if (flag === 'c' && value.startsWith('-'))
                    return false;
                if (flag === 'o' || flag === 'O')
                    consumesNext = offset === flags.length - 1;
            }
            if (consumesNext)
                index += 1;
            continue;
        }
        return false;
    }
    return true;
}
function lexBash(input) {
    const tokens = [];
    const heredocs = [];
    let word = '';
    let hasWord = false;
    let dynamic = false;
    let substitutions = [];
    let index = 0;
    const append = (char) => {
        word += char;
        hasWord = true;
    };
    const flushWord = () => {
        if (hasWord) {
            tokens.push({
                kind: 'word',
                value: word,
                dynamic,
                ...(substitutions.length === 0 ? {} : { substitutions }),
            });
            word = '';
            hasWord = false;
            dynamic = false;
            substitutions = [];
        }
    };
    const pushSeparator = (value) => {
        flushWord();
        tokens.push({ kind: 'sep', value });
    };
    while (index < input.length) {
        const char = input[index] ?? '';
        if (heredocs.length > 0 && char === '\n') {
            flushWord();
            tokens.push({ kind: 'sep', value: '\n' });
            index += 1;
            for (const heredoc of heredocs) {
                const body = [];
                while (index <= input.length) {
                    const lineEnd = input.indexOf('\n', index);
                    const end = lineEnd < 0 ? input.length : lineEnd;
                    let line = input.slice(index, end);
                    if (line.endsWith('\r'))
                        line = line.slice(0, -1);
                    if (heredoc.stripTabs)
                        line = line.replace(/^\t+/, '');
                    index = lineEnd < 0 ? input.length : lineEnd + 1;
                    if (line === heredoc.delimiter)
                        break;
                    body.push(line);
                    if (lineEnd < 0)
                        break;
                }
                heredoc.token.heredocBody = body.length === 0 ? '' : `${body.join('\n')}\n`;
            }
            heredocs.length = 0;
            continue;
        }
        if (char === ' ' || char === '\t' || char === '\r') {
            flushWord();
            index += 1;
            continue;
        }
        if (char === '\n') {
            pushSeparator('\n');
            index += 1;
            continue;
        }
        if (char === '#' && !hasWord) {
            while (index < input.length && input[index] !== '\n')
                index += 1;
            continue;
        }
        if (char === '\\') {
            const next = input[index + 1];
            if (next === '\n') {
                index += 2;
                continue;
            }
            if (next !== undefined) {
                append(next);
                index += 2;
                continue;
            }
            index += 1;
            continue;
        }
        if (char === "'") {
            index += 1;
            while (index < input.length && input[index] !== "'") {
                append(input[index] ?? '');
                index += 1;
            }
            if (input[index] === "'")
                index += 1;
            continue;
        }
        if (char === '"') {
            index += 1;
            while (index < input.length && input[index] !== '"') {
                const inner = input[index] ?? '';
                if (inner === '\\') {
                    const next = input[index + 1];
                    if (next === '\n') {
                        index += 2;
                        continue;
                    }
                    if (next === '"' || next === '\\' || next === '$' || next === '`') {
                        append(next);
                        index += 2;
                        continue;
                    }
                    append('\\');
                    index += 1;
                    continue;
                }
                if (inner === '$' && input[index + 1] === '(' && input[index + 2] !== '(') {
                    const nested = readCommandSubstitution(input, index + 1);
                    if (nested !== undefined) {
                        substitutions.push(nested.script);
                        dynamic = true;
                        word += input.slice(index, nested.end);
                        hasWord = true;
                        index = nested.end;
                        continue;
                    }
                }
                if (inner === '`') {
                    const nested = readBacktickSubstitution(input, index);
                    if (nested !== undefined) {
                        substitutions.push(nested.script);
                        dynamic = true;
                        word += input.slice(index, nested.end);
                        hasWord = true;
                        index = nested.end;
                        continue;
                    }
                }
                if (inner === '$' || inner === '`')
                    dynamic = true;
                append(inner);
                index += 1;
            }
            if (input[index] === '"')
                index += 1;
            continue;
        }
        if (char === '$' && input[index + 1] === '(' && input[index + 2] !== '(') {
            const nested = readCommandSubstitution(input, index + 1);
            if (nested !== undefined) {
                substitutions.push(nested.script);
                dynamic = true;
                word += input.slice(index, nested.end);
                hasWord = true;
                index = nested.end;
                continue;
            }
        }
        if (char === '`') {
            const nested = readBacktickSubstitution(input, index);
            if (nested !== undefined) {
                substitutions.push(nested.script);
                dynamic = true;
                word += input.slice(index, nested.end);
                hasWord = true;
                index = nested.end;
                continue;
            }
        }
        if (char === '$' && input[index + 1] === "'") {
            const parsed = readAnsiCQuoted(input, index);
            for (const decoded of parsed.value)
                append(decoded);
            if (parsed.value.length === 0)
                hasWord = true;
            index = parsed.end;
            continue;
        }
        if (char === '`' || char === '$') {
            dynamic = true;
            append(char);
            index += 1;
            continue;
        }
        if (char === '&' && input[index + 1] === '&') {
            pushSeparator('&&');
            index += 2;
            continue;
        }
        if (char === '|' && input[index + 1] === '|') {
            pushSeparator('||');
            index += 2;
            continue;
        }
        if (char === '|' && input[index + 1] === '&') {
            pushSeparator('|&');
            index += 2;
            continue;
        }
        if (char === ';' || char === '|' || char === '(' || char === ')') {
            pushSeparator(char);
            index += 1;
            continue;
        }
        if (char === '&' && input[index + 1] !== '>') {
            pushSeparator('&');
            index += 1;
            continue;
        }
        if (char === '<' || char === '>' || (char === '&' && input[index + 1] === '>')) {
            if (hasWord && /^\d+$/.test(word)) {
                word = '';
                hasWord = false;
                dynamic = false;
            }
            else {
                flushWord();
            }
            const operator = redirectOperatorAt(input, index) ?? char;
            index += operator.length;
            if (operator === '<<' || operator === '<<-') {
                const parsed = readHeredocDelimiter(input, index);
                index = parsed.end;
                const token = { kind: 'redirect', value: operator, consumesWord: false };
                tokens.push(token);
                if (parsed.delimiter.length > 0)
                    heredocs.push({ delimiter: parsed.delimiter, stripTabs: operator === '<<-', token });
            }
            else {
                tokens.push({ kind: 'redirect', value: operator, consumesWord: true });
            }
            continue;
        }
        append(char);
        index += 1;
    }
    flushWord();
    return tokens;
}
function lexPwsh(input) {
    const tokens = [];
    let word = '';
    let hasWord = false;
    let dynamic = false;
    let index = 0;
    const append = (char) => {
        word += char;
        hasWord = true;
    };
    const flushWord = () => {
        if (hasWord) {
            tokens.push({ kind: 'word', value: word, dynamic });
            word = '';
            hasWord = false;
            dynamic = false;
        }
    };
    const pushSeparator = (value) => {
        flushWord();
        tokens.push({ kind: 'sep', value });
    };
    while (index < input.length) {
        const char = input[index] ?? '';
        if (char === ' ' || char === '\t' || char === '\r') {
            flushWord();
            index += 1;
            continue;
        }
        if (char === '`') {
            const next = input[index + 1];
            if (next === '\n') {
                index += 2;
                continue;
            }
            if (next === '\r' && input[index + 2] === '\n') {
                index += 3;
                continue;
            }
            if (next !== undefined) {
                append(next);
                index += 2;
                continue;
            }
            index += 1;
            continue;
        }
        if (char === '\n') {
            pushSeparator('\n');
            index += 1;
            continue;
        }
        if (char === '#' && !hasWord) {
            while (index < input.length && input[index] !== '\n')
                index += 1;
            continue;
        }
        if (char === '<' && input[index + 1] === '#' && !hasWord) {
            const close = input.indexOf('#>', index + 2);
            index = close < 0 ? input.length : close + 2;
            continue;
        }
        if (char === '@' && (input[index + 1] === "'" || input[index + 1] === '"')) {
            const quote = input[index + 1] ?? "'";
            const afterHeader = index + 2;
            if (input[afterHeader] === '\n' || (input[afterHeader] === '\r' && input[afterHeader + 1] === '\n')) {
                flushWord();
                index = input[afterHeader] === '\r' ? afterHeader + 2 : afterHeader + 1;
                while (index < input.length) {
                    const lineEnd = input.indexOf('\n', index);
                    const end = lineEnd < 0 ? input.length : lineEnd;
                    const line = input.slice(index, end).replace(/\r$/, '');
                    index = lineEnd < 0 ? input.length : lineEnd + 1;
                    if (line.trim() === `${quote}@`)
                        break;
                }
                tokens.push({ kind: 'word', value: '@here-string@', dynamic: false });
                continue;
            }
        }
        if (char === "'") {
            index += 1;
            while (index < input.length) {
                const inner = input[index] ?? '';
                if (inner === "'") {
                    if (input[index + 1] === "'") {
                        append("'");
                        index += 2;
                        continue;
                    }
                    index += 1;
                    break;
                }
                append(inner);
                index += 1;
            }
            continue;
        }
        if (char === '"') {
            index += 1;
            while (index < input.length) {
                const inner = input[index] ?? '';
                if (inner === '`' && index + 1 < input.length) {
                    append(input[index + 1] ?? '');
                    index += 2;
                    continue;
                }
                if (inner === '"') {
                    if (input[index + 1] === '"') {
                        append('"');
                        index += 2;
                        continue;
                    }
                    index += 1;
                    break;
                }
                if (inner === '$')
                    dynamic = true;
                append(inner);
                index += 1;
            }
            continue;
        }
        if (char === '$') {
            dynamic = true;
            append(char);
            index += 1;
            continue;
        }
        if (char === '&' && input[index + 1] === '&') {
            pushSeparator('&&');
            index += 2;
            continue;
        }
        if (char === '|' && input[index + 1] === '|') {
            pushSeparator('||');
            index += 2;
            continue;
        }
        if (char === '&' && input[index + 1] !== '>') {
            if (!hasWord) {
                tokens.push({ kind: 'word', value: '&', dynamic: false });
                index += 1;
                continue;
            }
            pushSeparator('&');
            index += 1;
            continue;
        }
        if (char === ';' || char === '|' || char === '(' || char === ')') {
            pushSeparator(char);
            index += 1;
            continue;
        }
        if (char === '<' || char === '>' || (char === '&' && input[index + 1] === '>')) {
            if (hasWord && (/^\d+$/.test(word) || word === '*')) {
                word = '';
                hasWord = false;
                dynamic = false;
            }
            else {
                flushWord();
            }
            const operator = redirectOperatorAt(input, index) ?? char;
            index += operator.length;
            tokens.push({ kind: 'redirect', value: operator, consumesWord: true });
            continue;
        }
        append(char);
        index += 1;
    }
    flushWord();
    return tokens;
}
function splitCommands(tokens, flavor) {
    const items = [];
    let words = [];
    let heredocs = [];
    let skipRedirectTarget = false;
    const finish = () => {
        if (words.length > 0) {
            items.push({ kind: 'command', words, ...(heredocs.length === 0 ? {} : { heredocs }) });
            words = [];
        }
        heredocs = [];
        skipRedirectTarget = false;
    };
    for (const token of tokens) {
        if (token.kind === 'redirect') {
            if (token.heredocBody !== undefined)
                heredocs.push(token.heredocBody);
            skipRedirectTarget = token.consumesWord;
            continue;
        }
        if (token.kind === 'word') {
            if (skipRedirectTarget) {
                skipRedirectTarget = false;
                continue;
            }
            words.push(token);
            continue;
        }
        if (token.value === '(' || token.value === ')') {
            finish();
            if (flavor === 'bash')
                items.push(token.value === '(' ? { kind: 'subshell-start' } : { kind: 'subshell-end' });
            continue;
        }
        finish();
    }
    finish();
    return items;
}
function commandBaseName(value) {
    return basename(value.replace(/\\/g, '/')).toLowerCase();
}
function isAssignment(value) {
    return /^[A-Za-z_][A-Za-z0-9_]*=/.test(value);
}
function skipEnvStyle(words, start, optionsWithValue, skipAssignments) {
    let index = start + 1;
    while (index < words.length) {
        const token = words[index];
        if (token === undefined || token.dynamic)
            return index;
        const value = token.value;
        if (value === '--')
            return index + 1;
        if (value.startsWith('-') && value.length > 1) {
            const name = value.includes('=') ? value.slice(0, value.indexOf('=')) : value;
            index += optionsWithValue.has(name) && !value.includes('=') ? 2 : 1;
            continue;
        }
        if (skipAssignments && isAssignment(value)) {
            index += 1;
            continue;
        }
        break;
    }
    return index;
}
function skipWrapper(words, index, name) {
    if (name === 'env') {
        return skipEnvStyle(words, index, new Set(['-u', '--unset', '-C', '--chdir', '--argv0', '-S', '--split-string']), true);
    }
    if (name === 'sudo' || name === 'doas') {
        return skipEnvStyle(words, index, new Set(['-u', '-g', '-h', '-p', '-C', '-T', '-r', '-t', '-U', '-a', '-c']), true);
    }
    if (name === 'nohup' || name === 'winpty' || name === 'builtin')
        return index + 1;
    if (name === 'exec') {
        let cursor = index + 1;
        while (cursor < words.length) {
            const value = words[cursor]?.value ?? '';
            if (value === '-a')
                cursor += 2;
            else if (value === '-c' || value === '-l' || value === '--')
                cursor += 1;
            else
                break;
        }
        return cursor;
    }
    if (name === 'command') {
        let cursor = index + 1;
        while (cursor < words.length) {
            const value = words[cursor]?.value ?? '';
            if (value === '-p' || value === '--')
                cursor += 1;
            else
                break;
        }
        return cursor;
    }
    if (name === 'nice')
        return skipEnvStyle(words, index, new Set(['-n', '--adjustment']), false);
    if (name === 'stdbuf')
        return skipEnvStyle(words, index, new Set(['-i', '-o', '-e', '--input', '--output', '--error']), false);
    if (name === 'timeout') {
        let cursor = skipEnvStyle(words, index, new Set(['-s', '--signal', '-k', '--kill-after']), false);
        if (cursor < words.length && words[cursor]?.dynamic === false && !(words[cursor]?.value ?? '').startsWith('-'))
            cursor += 1;
        return cursor;
    }
    if (name === 'xargs')
        return skipEnvStyle(words, index, new Set(['-n', '--max-args', '-I', '--replace', '-P', '--max-procs', '-L', '--max-lines', '-s', '--max-chars', '-d', '--delimiter', '-E', '--eof', '-a', '--arg-file']), false);
    if (name === 'start-process' || name === 'saps' || name === 'start') {
        const withValue = new Set([
            '-filepath', '-argumentlist', '-workingdirectory', '-verb', '-windowstyle', '-credential',
            '-redirectstandardoutput', '-redirectstandarderror', '-redirectstandardinput',
        ]);
        let cursor = index + 1;
        while (cursor < words.length) {
            const token = words[cursor];
            if (token === undefined || token.dynamic)
                break;
            const lower = token.value.toLowerCase();
            if (lower === '--')
                return cursor + 1;
            if (lower.startsWith('-') && lower.length > 1) {
                cursor += withValue.has(lower) && !lower.includes('=') ? 2 : 1;
                continue;
            }
            break;
        }
        return cursor;
    }
    return undefined;
}
const PRIVILEGE_COMMANDS = new Set(['sudo', 'sudo.exe', 'doas', 'doas.exe']);
function stripCommandPrefixesDetailed(words, flavor) {
    let index = 0;
    let privilege;
    const record = (name) => {
        if (privilege === undefined && PRIVILEGE_COMMANDS.has(name))
            privilege = name;
    };
    if (flavor === 'pwsh') {
        while (index < words.length) {
            const token = words[index];
            if (token === undefined || token.dynamic)
                break;
            if (token.value === '&' || token.value === '.') {
                index += 1;
                continue;
            }
            const name = commandBaseName(token.value);
            record(name);
            if (name === 'start-process' || name === 'saps' || name === 'start') {
                const withValue = new Set(['-argumentlist', '-workingdirectory', '-verb', '-windowstyle', '-credential', '-redirectstandardoutput', '-redirectstandarderror', '-redirectstandardinput']);
                let cursor = index + 1;
                while (cursor < words.length) {
                    const argument = words[cursor];
                    if (argument === undefined || argument.dynamic)
                        break;
                    const lower = argument.value.toLowerCase();
                    if (lower === '-filepath') {
                        const target = words[cursor + 1];
                        if (target !== undefined && !target.dynamic)
                            record(commandBaseName(target.value));
                        break;
                    }
                    if (lower === '--') {
                        const target = words[cursor + 1];
                        if (target !== undefined && !target.dynamic)
                            record(commandBaseName(target.value));
                        break;
                    }
                    if (lower.startsWith('-') && lower.length > 1) {
                        cursor += withValue.has(lower) && !lower.includes('=') ? 2 : 1;
                        continue;
                    }
                    record(commandBaseName(argument.value));
                    break;
                }
            }
            const after = skipWrapper(words, index, name);
            if (after !== undefined) {
                index = after;
                continue;
            }
            break;
        }
        return { start: index, ...(privilege === undefined ? {} : { privilege }) };
    }
    const keywords = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', 'time', '{', '}', 'exec', 'command', 'builtin']);
    while (index < words.length) {
        const token = words[index];
        if (token === undefined)
            break;
        if (token.dynamic)
            break;
        const value = token.value;
        if (isAssignment(value)) {
            index += 1;
            continue;
        }
        record(commandBaseName(value));
        if (keywords.has(value)) {
            if (value === 'exec' || value === 'command' || value === 'builtin') {
                const after = skipWrapper(words, index, value);
                if (after !== undefined) {
                    index = after;
                    continue;
                }
            }
            index += 1;
            continue;
        }
        const after = skipWrapper(words, index, commandBaseName(value));
        if (after !== undefined) {
            record(commandBaseName(value));
            index = after;
            continue;
        }
        break;
    }
    return { start: index, ...(privilege === undefined ? {} : { privilege }) };
}
function stripCommandPrefixes(words, flavor) {
    return stripCommandPrefixesDetailed(words, flavor).start;
}
function extractNestedInvocation(commandName, args, parentFlavor) {
    const bashShells = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash']);
    const pwshShells = new Set(['pwsh', 'powershell', 'pwsh.exe', 'powershell.exe']);
    if (bashShells.has(commandName)) {
        for (let index = 0; index < args.length; index += 1) {
            const token = args[index];
            if (token === undefined || token.dynamic)
                return undefined;
            const value = token.value;
            if (value === '--')
                return undefined;
            if (value === '-c' || value === '--command') {
                const script = args[index + 1];
                return script !== undefined && !script.dynamic ? { script: script.value, flavor: 'bash' } : undefined;
            }
            if (/^-[A-Za-z]+$/.test(value) && value.length > 2 && value.includes('c')) {
                const script = args[index + 1];
                return script !== undefined && !script.dynamic ? { script: script.value, flavor: 'bash' } : undefined;
            }
            if (!value.startsWith('-'))
                return undefined;
        }
        return undefined;
    }
    if (pwshShells.has(commandName)) {
        for (let index = 0; index < args.length; index += 1) {
            const token = args[index];
            if (token === undefined || token.dynamic)
                return undefined;
            const lower = token.value.toLowerCase();
            if (lower === '-command' || lower === '-c' || lower === '/command' || lower === '/c') {
                const remaining = args.slice(index + 1);
                if (remaining.length === 0 || remaining.some(item => item.dynamic))
                    return undefined;
                return { script: remaining.map(item => item.value).join(' '), flavor: 'pwsh' };
            }
            if (lower === '-encodedcommand' || lower === '-e' || lower === '-ec' || lower === '-enc' || lower === '-file' || lower === '-f') {
                return undefined;
            }
            if (lower === '-executionpolicy' || lower === '-ep' || lower === '-workingdirectory' || lower === '-wd') {
                index += 1;
                continue;
            }
            if (lower.startsWith('-') || lower.startsWith('/'))
                continue;
            return undefined;
        }
        return undefined;
    }
    if (commandName === 'eval') {
        if (args.length === 0 || args.some(item => item.dynamic))
            return undefined;
        return { script: args.map(item => item.value).join(' '), flavor: 'bash' };
    }
    if (parentFlavor === 'pwsh' && (commandName === 'invoke-expression' || commandName === 'iex')) {
        if (args.length === 0 || args.some(item => item.dynamic))
            return undefined;
        return { script: args.map(item => item.value).join(' '), flavor: 'pwsh' };
    }
    return undefined;
}
function isWithinRoot(root, candidate) {
    return relativeWithin(root, canonicalTarget(candidate)) !== undefined;
}
function updateCwd(current, argv, flavor) {
    const args = argv.slice(1);
    let target;
    if (flavor === 'pwsh') {
        for (let index = 0; index < args.length; index += 1) {
            const token = args[index];
            if (token === undefined)
                break;
            if (token.dynamic)
                return undefined;
            const lower = token.value.toLowerCase();
            if (lower === '-path' || lower === '-literalpath') {
                target = args[index + 1];
                break;
            }
            if (lower.startsWith('-'))
                continue;
            target = token;
            break;
        }
    }
    else {
        for (const token of args) {
            if (token.dynamic)
                return undefined;
            if (token.value === '--')
                continue;
            if (token.value.startsWith('-') && token.value.length > 1 && token.value !== '-')
                continue;
            target = token;
            break;
        }
    }
    if (target === undefined || target.dynamic)
        return undefined;
    const raw = target.value;
    if (raw === '-' || raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\') || raw.includes('$') || raw.includes('%')) {
        return undefined;
    }
    let absolute;
    if (isAbsolute(raw))
        absolute = resolve(raw);
    else if (current !== undefined)
        absolute = resolve(current, raw);
    else
        return undefined;
    try {
        if (!statSync(absolute).isDirectory())
            return undefined;
    }
    catch {
        return undefined;
    }
    return canonicalPath(absolute);
}
function commitHasNoVerify(args) {
    const longWithValue = new Set([
        '--message', '--file', '--author', '--date', '--template', '--cleanup', '--fixup', '--squash',
        '--trailer', '--reuse-message', '--reedit-message', '--pathspec-from-file',
    ]);
    let afterDoubleDash = false;
    for (let index = 0; index < args.length; index += 1) {
        const token = args[index];
        if (token === undefined)
            break;
        if (afterDoubleDash || token.dynamic)
            continue;
        const value = token.value;
        if (value === '--') {
            afterDoubleDash = true;
            continue;
        }
        if (value === '--no-verify')
            return true;
        if (value.startsWith('--')) {
            const name = value.includes('=') ? value.slice(0, value.indexOf('=')) : value;
            if (longWithValue.has(name) && !value.includes('='))
                index += 1;
            continue;
        }
        if (value.startsWith('-') && value.length > 1) {
            for (let offset = 1; offset < value.length; offset += 1) {
                const flag = value[offset] ?? '';
                if (flag === 'n')
                    return true;
                if (flag === 'C' || flag === 'c' || flag === 'F' || flag === 'm' || flag === 't' || flag === 'S' || flag === 'u') {
                    if (offset === value.length - 1 && ['C', 'c', 'F', 'm', 't'].includes(flag))
                        index += 1;
                    break;
                }
            }
        }
    }
    return false;
}
function findGitDir(start) {
    let directory = start;
    for (;;) {
        const dotGit = join(directory, '.git');
        try {
            const stats = statSync(dotGit);
            if (stats.isDirectory())
                return dotGit;
            if (stats.isFile()) {
                const content = readFileSync(dotGit, 'utf8');
                const match = /^gitdir:[ \t]*(.+)$/m.exec(content);
                if (match?.[1] !== undefined)
                    return resolve(directory, match[1].trim());
            }
        }
        catch {
            // Keep walking upward; a parent may own the repository.
        }
        const parent = dirname(directory);
        if (parent === directory)
            return undefined;
        directory = parent;
    }
}
function currentBranch(gitCwd, repoOverridden) {
    if (gitCwd === undefined || repoOverridden)
        return undefined;
    const gitDir = findGitDir(gitCwd);
    if (gitDir === undefined)
        return undefined;
    try {
        const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
        const match = /^ref:[ \t]*refs\/heads\/(.+)$/.exec(head);
        return match?.[1]?.trim();
    }
    catch {
        return undefined;
    }
}
function commitViolation() {
    return {
        kind: 'commit-no-verify',
        summary: 'git commit --no-verify',
        reason: 'DSH Game Studio safety guard: refusing `git commit --no-verify` (`-n`) in an initialized studio project because it bypasses repository hooks. Re-run the commit without the bypass flag and fix any hook failure it reports.',
    };
}
function forcePushViolation(branch) {
    const broad = branch === 'main/master';
    const target = broad ? 'the protected branches main/master' : `protected branch ${JSON.stringify(branch)}`;
    return {
        kind: 'force-push-protected',
        ...(broad ? {} : { branch }),
        summary: `force push to ${target}`,
        reason: `DSH Game Studio safety guard: refusing to force-push to ${target}. Use a normal push for this branch, or move the work to a feature branch and push that normally. If rewriting this branch is intentional, ask the user to confirm and perform it outside the guarded tool call.`,
    };
}
function genericForcePushViolation() {
    return {
        kind: 'force-push',
        summary: 'force push',
        reason: 'DSH Game Studio safety guard: refusing to force-push in an initialized studio project. Use a normal push, or move the work to a feature branch and push that normally. If rewriting history is intentional, ask the user to confirm and perform it outside the guarded tool call.',
    };
}
function destructiveGitViolation(summary, detail) {
    return {
        kind: 'destructive-git',
        summary,
        reason: `DSH Game Studio safety guard: refusing \`${summary}\` in an initialized studio project because it can discard uncommitted work. ${detail} If this is intentional, ask the user to confirm and run it outside the guarded tool call.`,
    };
}
function recursiveDeleteViolation() {
    return {
        kind: 'recursive-delete',
        summary: 'recursive forced deletion',
        reason: 'DSH Game Studio safety guard: refusing recursive forced file deletion in an initialized studio project. Delete the specific files you created, or ask the user to confirm a broader cleanup and perform it outside the guarded tool call.',
    };
}
function privilegeViolation(summary, detail) {
    return {
        kind: 'privilege-escalation',
        summary,
        reason: `DSH Game Studio safety guard: refusing \`${summary}\` in an initialized studio project. ${detail} Do not elevate privileges from a studio tool call; ask the user to run it outside the guarded tool call when it is truly needed.`,
    };
}
function permissionsViolation(mode) {
    return {
        kind: 'unsafe-permissions',
        summary: `chmod ${mode}`,
        reason: `DSH Game Studio safety guard: refusing \`chmod ${mode}\` in an initialized studio project because world-writable permissions are unsafe. Use a scoped mode such as 755 for executables or 644 for files.`,
    };
}
function shortFlagsInclude(value, flag) {
    return value.startsWith('-') && !value.startsWith('--') && value.slice(1).includes(flag);
}
function isRecursiveForceRm(args) {
    let recursive = false;
    let force = false;
    let afterDoubleDash = false;
    for (const token of args) {
        if (token.dynamic)
            continue;
        const value = token.value;
        if (afterDoubleDash)
            continue;
        if (value === '--') {
            afterDoubleDash = true;
            continue;
        }
        if (value === '--recursive')
            recursive = true;
        if (value === '--force')
            force = true;
        if (shortFlagsInclude(value, 'r') || shortFlagsInclude(value, 'R'))
            recursive = true;
        if (shortFlagsInclude(value, 'f'))
            force = true;
    }
    return recursive && force;
}
function cleanForces(args) {
    let dryRun = false;
    let force = false;
    let consumesNext = false;
    for (const token of args) {
        if (consumesNext) {
            consumesNext = false;
            continue;
        }
        if (token.dynamic)
            continue;
        const value = token.value;
        if (value === '--')
            break;
        if (value === '--dry-run') {
            dryRun = true;
            continue;
        }
        if (value === '--force') {
            force = true;
            continue;
        }
        if (value === '--exclude') {
            consumesNext = true;
            continue;
        }
        if (value.startsWith('--exclude='))
            continue;
        if (value.startsWith('-') && !value.startsWith('--') && value.length > 1) {
            const flags = value.slice(1);
            for (let index = 0; index < flags.length; index += 1) {
                const flag = flags[index];
                if (flag === 'n')
                    dryRun = true;
                else if (flag === 'f')
                    force = true;
                else if (flag === 'e') {
                    if (index === flags.length - 1)
                        consumesNext = true;
                    break;
                }
            }
        }
    }
    return force && !dryRun;
}
function resetIsHard(args) {
    for (const token of args) {
        if (token.dynamic)
            continue;
        if (token.value === '--')
            break;
        if (token.value === '--hard')
            return true;
    }
    return false;
}
function unsafeChmodMode(mode) {
    if (/^(?:0?[0-7]?777)$/u.test(mode))
        return true;
    for (const clause of mode.split(',')) {
        const match = /^([ugoa]*)([+=-])([rwxXst]*)$/u.exec(clause);
        if (match === null)
            continue;
        const who = match[1] ?? '';
        const operator = match[2] ?? '';
        const permissions = match[3] ?? '';
        if ((operator !== '+' && operator !== '=') || !permissions.includes('w'))
            continue;
        if (who.includes('o') || who.includes('a') || (who.includes('u') && who.includes('g') && who.includes('o')))
            return true;
    }
    return false;
}
function isPowerShellRecursiveDelete(argv) {
    for (const token of argv.slice(1)) {
        if (token.dynamic)
            continue;
        if (/^-(?:r|re|rec|recu|recur|recurs|recurse)$/iu.test(token.value))
            return true;
    }
    return false;
}
function normalizePushDestination(destination, gitCwd, repoOverridden) {
    if (destination === 'HEAD' || destination === '@')
        return currentBranch(gitCwd, repoOverridden);
    if (destination.startsWith('refs/heads/'))
        return destination.slice('refs/heads/'.length);
    if (destination.startsWith('refs/'))
        return undefined;
    return destination;
}
function isProtectedBranch(branch) {
    return branch === 'main' || branch === 'master';
}
function analyzePush(args, gitCwd, repoOverridden) {
    let forceFlag = false;
    let broad = false;
    let dynamicAny = false;
    let afterDoubleDash = false;
    const positionals = [];
    for (let index = 0; index < args.length; index += 1) {
        const token = args[index];
        if (token === undefined)
            break;
        if (token.dynamic) {
            dynamicAny = true;
            if (!afterDoubleDash)
                positionals.push(token);
            continue;
        }
        const value = token.value;
        if (afterDoubleDash) {
            positionals.push(token);
            continue;
        }
        if (value === '--') {
            afterDoubleDash = true;
            continue;
        }
        if (value.startsWith('--')) {
            const equal = value.indexOf('=');
            const name = equal >= 0 ? value.slice(0, equal) : value;
            if (name === '--force' || name === '--force-with-lease') {
                forceFlag = true;
                continue;
            }
            if (name === '--force-if-includes')
                continue;
            if (name === '--all' || name === '--branches' || name === '--mirror') {
                broad = true;
                continue;
            }
            if (['--repo', '--receive-pack', '--exec', '--push-option'].includes(name) && equal < 0 && index + 1 < args.length) {
                index += 1;
                if (args[index]?.dynamic === true)
                    dynamicAny = true;
            }
            continue;
        }
        if (value.startsWith('-') && value.length > 1) {
            for (let offset = 1; offset < value.length; offset += 1) {
                const flag = value[offset] ?? '';
                if (flag === 'f')
                    forceFlag = true;
                if (flag === 'o') {
                    if (offset === value.length - 1 && index + 1 < args.length) {
                        index += 1;
                        if (args[index]?.dynamic === true)
                            dynamicAny = true;
                    }
                    break;
                }
            }
            continue;
        }
        positionals.push(token);
    }
    if (broad && forceFlag)
        return forcePushViolation('main/master');
    const refspecs = positionals.slice(1);
    for (const refspec of refspecs) {
        if (refspec.dynamic)
            continue;
        let raw = refspec.value;
        const forced = forceFlag || raw.startsWith('+');
        if (!forced)
            continue;
        if (raw.startsWith('+'))
            raw = raw.slice(1);
        if (raw.startsWith(':'))
            continue;
        const colon = raw.indexOf(':');
        const destination = colon >= 0 ? raw.slice(colon + 1) : raw;
        if (destination.length === 0)
            continue;
        const branch = normalizePushDestination(destination, gitCwd, repoOverridden);
        if (isProtectedBranch(branch))
            return forcePushViolation(branch);
        if (forced)
            return genericForcePushViolation();
    }
    if (forceFlag && refspecs.length === 0 && !dynamicAny) {
        const branch = currentBranch(gitCwd, repoOverridden);
        if (isProtectedBranch(branch))
            return forcePushViolation(branch);
        return genericForcePushViolation();
    }
    if (forceFlag)
        return genericForcePushViolation();
    return undefined;
}
function analyzeGit(args, cwd, root) {
    let gitCwd = cwd;
    let repoOverridden = false;
    let index = 0;
    const longWithValue = new Set(['--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);
    while (index < args.length) {
        const token = args[index];
        if (token === undefined)
            break;
        if (token.dynamic)
            return undefined;
        const value = token.value;
        if (value === '--') {
            index += 1;
            break;
        }
        if (value === '-C' || (value.startsWith('-C') && value.length > 2)) {
            let pathValue;
            if (value === '-C') {
                const next = args[index + 1];
                if (next === undefined || next.dynamic)
                    return undefined;
                pathValue = next.value;
                index += 2;
            }
            else {
                pathValue = value.slice(2);
                index += 1;
            }
            if (pathValue.length === 0)
                return undefined;
            if (isAbsolute(pathValue))
                gitCwd = canonicalPath(resolve(pathValue));
            else if (gitCwd !== undefined)
                gitCwd = canonicalPath(resolve(gitCwd, pathValue));
            else
                return undefined;
            continue;
        }
        if (value === '-c' || (value.startsWith('-c') && value.length > 2)) {
            if (value === '-c') {
                if (index + 1 >= args.length)
                    return undefined;
                index += 2;
            }
            else {
                index += 1;
            }
            continue;
        }
        if (value.startsWith('--git-dir') || value.startsWith('--work-tree'))
            repoOverridden = true;
        if (longWithValue.has(value)) {
            index += 2;
            continue;
        }
        if (value.startsWith('-')) {
            index += 1;
            continue;
        }
        break;
    }
    if (index >= args.length)
        return undefined;
    const subcommand = args[index];
    if (subcommand === undefined || subcommand.dynamic)
        return undefined;
    index += 1;
    if (gitCwd === undefined || !isWithinRoot(root, gitCwd))
        return undefined;
    const rest = args.slice(index);
    if (subcommand.value === 'commit' && commitHasNoVerify(rest))
        return commitViolation();
    if (subcommand.value === 'push')
        return analyzePush(rest, gitCwd, repoOverridden);
    if (subcommand.value === 'reset' && resetIsHard(rest)) {
        return destructiveGitViolation('git reset --hard', 'Commit or stash the work you want to keep first.');
    }
    if (subcommand.value === 'clean' && cleanForces(rest)) {
        return destructiveGitViolation('git clean -f', 'Preview the removal with `git clean -n` and delete only known generated files.');
    }
    return undefined;
}
function analyzeCommandString(command, flavor, initialCwd, root, depth) {
    if (depth > 4 || command.length === 0)
        return undefined;
    const tokens = flavor === 'bash' ? lexBash(command) : lexPwsh(command);
    const items = splitCommands(tokens, flavor);
    let cwd = initialCwd;
    const subshellStack = [];
    for (const item of items) {
        if (item.kind === 'subshell-start') {
            subshellStack.push(cwd);
            continue;
        }
        if (item.kind === 'subshell-end') {
            if (subshellStack.length > 0)
                cwd = subshellStack.pop();
            continue;
        }
        for (const word of item.words) {
            for (const script of word.substitutions ?? []) {
                const violation = analyzeCommandString(script, flavor, cwd, root, depth + 1);
                if (violation !== undefined)
                    return violation;
            }
        }
        const prefixes = stripCommandPrefixesDetailed(item.words, flavor);
        const start = prefixes.start;
        const argv = item.words.slice(start);
        const commandToken = argv[0];
        if (commandToken === undefined || commandToken.dynamic) {
            if (prefixes.privilege !== undefined) {
                const label = prefixes.privilege.startsWith('doas') ? 'doas' : 'sudo';
                return privilegeViolation(label, 'Run the command as your normal user; the studio does not need elevated privileges.');
            }
            continue;
        }
        const commandName = commandBaseName(commandToken.value);
        const isChangeDirectory = flavor === 'bash'
            ? commandName === 'cd' || commandName === 'pushd'
            : commandName === 'cd' || commandName === 'sl' || commandName === 'set-location' || commandName === 'chdir' || commandName === 'pushd' || commandName === 'push-location';
        if (isChangeDirectory) {
            cwd = updateCwd(cwd, argv, flavor);
            continue;
        }
        if (commandName === 'popd' || (flavor === 'pwsh' && commandName === 'pop-location')) {
            cwd = undefined;
            continue;
        }
        const nested = extractNestedInvocation(commandName, argv.slice(1), flavor);
        if (nested !== undefined) {
            const violation = analyzeCommandString(nested.script, nested.flavor, cwd, root, depth + 1);
            if (violation !== undefined)
                return violation;
        }
        if (flavor === 'bash' && item.heredocs !== undefined && isPosixShellName(commandName) && shellReadsHeredocScript(argv.slice(1))) {
            for (const body of item.heredocs) {
                const violation = analyzeCommandString(body, 'bash', cwd, root, depth + 1);
                if (violation !== undefined)
                    return violation;
            }
        }
        if (commandName === 'git' || commandName === 'git.exe') {
            const violation = analyzeGit(argv.slice(1), cwd, root);
            if (violation !== undefined)
                return violation;
        }
        if (flavor === 'bash' && (commandName === 'rm' || commandName === 'rm.exe') && isRecursiveForceRm(argv.slice(1))) {
            return recursiveDeleteViolation();
        }
        if (flavor === 'bash' && (commandName === 'chmod' || commandName === 'chmod.exe')) {
            const mode = argv.slice(1).find((token) => !token.dynamic && !token.value.startsWith('-'))?.value;
            if (mode !== undefined && unsafeChmodMode(mode))
                return permissionsViolation(mode);
        }
        if (flavor === 'pwsh' && ['remove-item', 'ri', 'rd', 'rm', 'rmdir', 'del', 'erase'].includes(commandName) && isPowerShellRecursiveDelete(argv)) {
            return recursiveDeleteViolation();
        }
        const privilege = prefixes.privilege ?? (PRIVILEGE_COMMANDS.has(commandName) ? commandName : undefined);
        if (privilege !== undefined) {
            const label = privilege.startsWith('doas') ? 'doas' : 'sudo';
            return privilegeViolation(label, 'Run the command as your normal user; the studio does not need elevated privileges.');
        }
    }
    return undefined;
}
/**
 * Inspect one bash or PowerShell command for blocked git operations in an
 * initialized project workspace. Returns undefined when the command is safe,
 * targets another directory, or cannot be parsed with confidence.
 */
export function findGitSafetyViolation(command, flavor, context) {
    try {
        const root = canonicalPath(context.workspaceRoot);
        let initialCwd = root;
        if (context.workdir !== undefined && context.workdir.length > 0) {
            const absolute = isAbsolute(context.workdir) ? resolve(context.workdir) : resolve(root, context.workdir);
            try {
                if (!existsSync(absolute) || !statSync(absolute).isDirectory())
                    return undefined;
            }
            catch {
                return undefined;
            }
            initialCwd = canonicalPath(absolute);
        }
        return analyzeCommandString(command, flavor, initialCwd, root, 0);
    }
    catch {
        return undefined;
    }
}
function protectedBranchName(branch) {
    return branch === 'main' || branch === 'master' || (branch?.startsWith('release/') ?? false);
}
function pushDestinations(args, gitCwd, repoOverridden) {
    const positionals = [];
    let broad = false;
    let afterDoubleDash = false;
    for (let index = 0; index < args.length; index += 1) {
        const token = args[index];
        if (token === undefined)
            break;
        if (token.dynamic) {
            if (!afterDoubleDash)
                positionals.push(token);
            continue;
        }
        const value = token.value;
        if (afterDoubleDash) {
            positionals.push(token);
            continue;
        }
        if (value === '--') {
            afterDoubleDash = true;
            continue;
        }
        if (value.startsWith('--')) {
            const equal = value.indexOf('=');
            const name = equal >= 0 ? value.slice(0, equal) : value;
            if (name === '--all' || name === '--branches' || name === '--mirror')
                broad = true;
            if (['--repo', '--receive-pack', '--exec', '--push-option'].includes(name) && equal < 0)
                index += 1;
            continue;
        }
        if (value.startsWith('-') && value.length > 1) {
            if (value.includes('o') && index + 1 < args.length)
                index += 1;
            continue;
        }
        positionals.push(token);
    }
    const refspecs = positionals.slice(1);
    const branches = [];
    if (refspecs.length === 0 || broad) {
        const branch = currentBranch(gitCwd, repoOverridden);
        if (branch !== undefined)
            branches.push(branch);
    }
    for (const refspec of refspecs) {
        if (refspec.dynamic)
            continue;
        let raw = refspec.value;
        if (raw.startsWith('+'))
            raw = raw.slice(1);
        if (raw.startsWith(':'))
            continue;
        const colon = raw.indexOf(':');
        const destination = colon >= 0 ? raw.slice(colon + 1) : raw;
        if (destination.length === 0)
            continue;
        const branch = normalizePushDestination(destination, gitCwd, repoOverridden);
        if (branch !== undefined)
            branches.push(branch);
    }
    return branches;
}
function collectGitAdvisories(args, cwd, root, actions, branches) {
    let gitCwd = cwd;
    let repoOverridden = false;
    let index = 0;
    const longWithValue = new Set(['--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);
    while (index < args.length) {
        const token = args[index];
        if (token === undefined)
            break;
        if (token.dynamic)
            return;
        const value = token.value;
        if (value === '--') {
            index += 1;
            break;
        }
        if (value === '-C' || (value.startsWith('-C') && value.length > 2)) {
            let pathValue;
            if (value === '-C') {
                const next = args[index + 1];
                if (next === undefined || next.dynamic)
                    return;
                pathValue = next.value;
                index += 2;
            }
            else {
                pathValue = value.slice(2);
                index += 1;
            }
            if (pathValue.length === 0)
                return;
            if (isAbsolute(pathValue))
                gitCwd = canonicalPath(resolve(pathValue));
            else if (gitCwd !== undefined)
                gitCwd = canonicalPath(resolve(gitCwd, pathValue));
            else
                return;
            continue;
        }
        if (value === '-c' || (value.startsWith('-c') && value.length > 2)) {
            if (value === '-c') {
                if (index + 1 >= args.length)
                    return;
                index += 2;
            }
            else
                index += 1;
            continue;
        }
        if (value.startsWith('--git-dir') || value.startsWith('--work-tree'))
            repoOverridden = true;
        if (longWithValue.has(value)) {
            index += 2;
            continue;
        }
        if (value.startsWith('-')) {
            index += 1;
            continue;
        }
        break;
    }
    if (index >= args.length)
        return;
    const subcommand = args[index];
    if (subcommand === undefined || subcommand.dynamic)
        return;
    index += 1;
    if (gitCwd === undefined || !isWithinRoot(root, gitCwd))
        return;
    const rest = args.slice(index);
    if (subcommand.value === 'push') {
        for (const branch of pushDestinations(rest, gitCwd, repoOverridden)) {
            if (protectedBranchName(branch))
                branches.add(branch);
        }
        return;
    }
    if (subcommand.value === 'tag') {
        const values = rest.filter((token) => !token.dynamic).map((token) => token.value);
        if (values.length === 0)
            return;
        const listing = values.some((value) => value === '-l' || value === '--list' || value === '-v' || value === '--verify' || /^-n[0-9]*$/u.test(value)
            || value === '--contains' || value === '--no-contains' || value === '--points-at' || value === '--merged' || value === '--no-merged'
            || value.startsWith('--sort') || value.startsWith('--format') || value === '--column' || value === '--no-column');
        if (!listing)
            actions.add('git tag');
        return;
    }
    if (subcommand.value === 'merge') {
        const values = rest.filter((token) => !token.dynamic).map((token) => token.value);
        if (!values.includes('--abort') && !values.includes('--quit'))
            actions.add('git merge');
    }
}
function collectShellAdvisories(command, flavor, initialCwd, root, depth, actions, branches) {
    if (depth > 4 || command.length === 0)
        return;
    const tokens = flavor === 'bash' ? lexBash(command) : lexPwsh(command);
    const items = splitCommands(tokens, flavor);
    let cwd = initialCwd;
    const subshellStack = [];
    for (const item of items) {
        if (item.kind === 'subshell-start') {
            subshellStack.push(cwd);
            continue;
        }
        if (item.kind === 'subshell-end') {
            if (subshellStack.length > 0)
                cwd = subshellStack.pop();
            continue;
        }
        for (const word of item.words) {
            for (const script of word.substitutions ?? []) {
                collectShellAdvisories(script, flavor, cwd, root, depth + 1, actions, branches);
            }
        }
        const start = stripCommandPrefixes(item.words, flavor);
        const argv = item.words.slice(start);
        const commandToken = argv[0];
        if (commandToken === undefined || commandToken.dynamic)
            continue;
        const commandName = commandBaseName(commandToken.value).toLowerCase();
        const isChangeDirectory = flavor === 'bash'
            ? commandName === 'cd' || commandName === 'pushd'
            : commandName === 'cd' || commandName === 'sl' || commandName === 'set-location' || commandName === 'chdir' || commandName === 'pushd' || commandName === 'push-location';
        if (isChangeDirectory) {
            cwd = updateCwd(cwd, argv, flavor);
            continue;
        }
        if (commandName === 'popd' || (flavor === 'pwsh' && commandName === 'pop-location')) {
            cwd = undefined;
            continue;
        }
        const nested = extractNestedInvocation(commandName, argv.slice(1), flavor);
        if (nested !== undefined)
            collectShellAdvisories(nested.script, nested.flavor, cwd, root, depth + 1, actions, branches);
        if (commandName === 'git' || commandName === 'git.exe')
            collectGitAdvisories(argv.slice(1), cwd, root, actions, branches);
        else if ((commandName === 'gh' || commandName === 'gh.exe') && argv[1]?.value === 'release' && ['create', 'upload', 'edit', 'delete'].includes(argv[2]?.value ?? ''))
            actions.add('gh release');
        else if ((commandName === 'butler' || commandName === 'butler.exe') && argv[1]?.value === 'push')
            actions.add('butler push');
        else if (['steamcmd', 'steamcmd.exe', 'steamcmd.sh'].includes(commandName) && argv.slice(1).some((token) => token.value === '+run_app_build'))
            actions.add('steamcmd +run_app_build');
    }
}
/**
 * Warning-only shell advisories: protected-branch pushes and release actions
 * that should be confirmed by the user. DSH pre-execute cannot carry a warning
 * with an allow decision, so these are appended after dispatch.
 */
export function findShellAdvisoryMessages(command, flavor, context) {
    try {
        const root = canonicalPath(context.workspaceRoot);
        let initialCwd = root;
        if (context.workdir !== undefined && context.workdir.length > 0) {
            const absolute = isAbsolute(context.workdir) ? resolve(context.workdir) : resolve(root, context.workdir);
            try {
                if (!existsSync(absolute) || !statSync(absolute).isDirectory())
                    return [];
            }
            catch {
                return [];
            }
            initialCwd = canonicalPath(absolute);
        }
        const actions = new Set();
        const branches = new Set();
        collectShellAdvisories(command, flavor, initialCwd, root, 0, actions, branches);
        const messages = [];
        for (const branch of branches) {
            messages.push(`Push to protected branch '${branch}' detected. Reminder: Ensure build passes, unit tests pass, and no open bugs the release gate blocks (S1; S1-S3 at workflow: full).`);
        }
        if (actions.size > 0) {
            messages.push(`This command runs ${[...actions].join(', ')}. Tagging, merging and deploying ask first (/hotfix, /team-release): go ahead only if the user approved this step.`);
        }
        return messages;
    }
    catch {
        return [];
    }
}
function collectGitInvocations(tokens, flavor, initialCwd, depth, out) {
    if (depth > 4)
        return;
    const items = splitCommands(tokens, flavor);
    let cwd = initialCwd;
    const subshellStack = [];
    for (const item of items) {
        if (item.kind === 'subshell-start') {
            subshellStack.push(cwd);
            continue;
        }
        if (item.kind === 'subshell-end') {
            if (subshellStack.length > 0)
                cwd = subshellStack.pop();
            continue;
        }
        for (const word of item.words) {
            for (const script of word.substitutions ?? []) {
                const nestedTokens = flavor === 'bash' ? lexBash(script) : lexPwsh(script);
                collectGitInvocations(nestedTokens, flavor, cwd, depth + 1, out);
            }
        }
        const start = stripCommandPrefixes(item.words, flavor);
        const argv = item.words.slice(start);
        const commandToken = argv[0];
        if (commandToken === undefined || commandToken.dynamic)
            continue;
        const commandName = commandBaseName(commandToken.value).toLowerCase();
        const isChangeDirectory = flavor === 'bash'
            ? commandName === 'cd' || commandName === 'pushd'
            : commandName === 'cd' || commandName === 'sl' || commandName === 'set-location' || commandName === 'chdir' || commandName === 'pushd' || commandName === 'push-location';
        if (isChangeDirectory) {
            cwd = updateCwd(cwd, argv, flavor);
            continue;
        }
        if (commandName === 'popd' || (flavor === 'pwsh' && commandName === 'pop-location')) {
            cwd = undefined;
            continue;
        }
        const nested = extractNestedInvocation(commandName, argv.slice(1), flavor);
        if (nested !== undefined) {
            const nestedTokens = nested.flavor === 'bash' ? lexBash(nested.script) : lexPwsh(nested.script);
            collectGitInvocations(nestedTokens, nested.flavor, cwd, depth + 1, out);
        }
        if (flavor === 'bash' && item.heredocs !== undefined && isPosixShellName(commandName) && shellReadsHeredocScript(argv.slice(1))) {
            for (const body of item.heredocs)
                collectGitInvocations(lexBash(body), 'bash', cwd, depth + 1, out);
        }
        if (!(commandName === 'git' || commandName === 'git.exe'))
            continue;
        const args = argv.slice(1);
        let index = 0;
        let gitCwd = cwd;
        let repoOverridden = false;
        const longWithValue = new Set(['--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);
        while (index < args.length) {
            const token = args[index];
            if (token === undefined)
                break;
            if (token.dynamic)
                break;
            const value = token.value;
            if (value === '--') {
                index += 1;
                break;
            }
            if (value === '-C' || (value.startsWith('-C') && value.length > 2)) {
                let pathValue;
                if (value === '-C') {
                    const next = args[index + 1];
                    if (next === undefined || next.dynamic) {
                        index = args.length;
                        break;
                    }
                    pathValue = next.value;
                    index += 2;
                }
                else {
                    pathValue = value.slice(2);
                    index += 1;
                }
                if (pathValue.length === 0) {
                    index = args.length;
                    break;
                }
                if (isAbsolute(pathValue))
                    gitCwd = canonicalPath(resolve(pathValue));
                else if (gitCwd !== undefined)
                    gitCwd = canonicalPath(resolve(gitCwd, pathValue));
                else
                    gitCwd = undefined;
                continue;
            }
            if (value === '-c' || (value.startsWith('-c') && value.length > 2)) {
                if (value === '-c') {
                    if (index + 1 >= args.length) {
                        index = args.length;
                        break;
                    }
                    index += 2;
                }
                else
                    index += 1;
                continue;
            }
            if (value.startsWith('--git-dir') || value.startsWith('--work-tree'))
                repoOverridden = true;
            if (longWithValue.has(value)) {
                index += 2;
                continue;
            }
            if (value.startsWith('-')) {
                index += 1;
                continue;
            }
            break;
        }
        const subcommand = args[index];
        if (subcommand === undefined || subcommand.dynamic)
            continue;
        out.push({
            subcommand: subcommand.value,
            args: args.slice(index + 1).map((token) => ({ value: token.value, dynamic: token.dynamic })),
            ...(gitCwd === undefined ? {} : { cwd: gitCwd }),
            repoOverridden,
        });
    }
}
/** Extract git subcommand invocations with their effective working directory. */
export function findGitCommandInvocations(command, flavor, context) {
    try {
        const root = canonicalPath(context.workspaceRoot);
        let initialCwd = root;
        if (context.workdir !== undefined && context.workdir.length > 0) {
            const absolute = isAbsolute(context.workdir) ? resolve(context.workdir) : resolve(root, context.workdir);
            try {
                if (!existsSync(absolute) || !statSync(absolute).isDirectory())
                    return [];
            }
            catch {
                return [];
            }
            initialCwd = canonicalPath(absolute);
        }
        const tokens = flavor === 'bash' ? lexBash(command) : lexPwsh(command);
        const out = [];
        collectGitInvocations(tokens, flavor, initialCwd, 0, out);
        return out;
    }
    catch {
        return [];
    }
}
//# sourceMappingURL=shell.js.map