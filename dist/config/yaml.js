/**
 * Small dependency-free YAML subset reader for studio configuration.
 *
 * Supports nested mappings, block sequences, inline sequences, quoted and
 * plain scalars, comments and repeated mapping blocks. It is deliberately not
 * a general YAML implementation; scalar configuration values stay strings so
 * callers can apply the studio's own enum rules.
 */
import { readFileSync } from 'node:fs';
function stripComment(raw) {
    let quote;
    for (let index = 0; index < raw.length; index += 1) {
        const char = raw[index];
        if (quote === '"' && char === '\\') {
            index += 1;
            continue;
        }
        if (quote !== undefined) {
            if (char === quote) {
                if (quote === "'" && raw[index + 1] === "'")
                    index += 1;
                else
                    quote = undefined;
            }
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === '#' && (index === 0 || /\s/u.test(raw[index - 1] ?? ''))) {
            return raw.slice(0, index).trimEnd();
        }
    }
    return raw.trimEnd();
}
function parseDouble(value) {
    try {
        const parsed = JSON.parse(value);
        if (typeof parsed === 'string')
            return parsed;
    }
    catch {
        // Fall through to the small YAML escape decoder below.
    }
    return value.slice(1, -1).replace(/\\(["\\/bfnrt])/gu, (_match, code) => {
        switch (code) {
            case 'n': return '\n';
            case 'r': return '\r';
            case 't': return '\t';
            case 'b': return '\b';
            case 'f': return '\f';
            default: return code;
        }
    });
}
function splitInline(text) {
    const parts = [];
    let current = '';
    let quote;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index] ?? '';
        if (quote === '"' && char === '\\') {
            current += char + (text[index + 1] ?? '');
            index += 1;
            continue;
        }
        if (quote !== undefined) {
            current += char;
            if (char === quote) {
                if (quote === "'" && text[index + 1] === "'") {
                    current += "'";
                    index += 1;
                }
                else
                    quote = undefined;
            }
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            current += char;
        }
        else if (char === ',') {
            parts.push(current.trim());
            current = '';
        }
        else
            current += char;
    }
    if (current.trim().length > 0)
        parts.push(current.trim());
    return parts;
}
function mappingColon(text) {
    let quote;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (quote === '"' && char === '\\') {
            index += 1;
            continue;
        }
        if (quote !== undefined) {
            if (char === quote) {
                if (quote === "'" && text[index + 1] === "'")
                    index += 1;
                else
                    quote = undefined;
            }
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === ':')
            return index;
    }
    return -1;
}
function decodeKey(raw) {
    const trimmed = raw.trim();
    if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
        const decoded = parseScalar(trimmed);
        return typeof decoded === 'string' ? decoded : trimmed;
    }
    return trimmed;
}
function flowBalance(text) {
    let depth = 0;
    let quote;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (quote === '"' && char === '\\') {
            index += 1;
            continue;
        }
        if (quote !== undefined) {
            if (char === quote) {
                if (quote === "'" && text[index + 1] === "'")
                    index += 1;
                else
                    quote = undefined;
            }
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === '#' && (index === 0 || /\s/u.test(text[index - 1] ?? '')))
            break;
        if (char === '[' || char === '{')
            depth += 1;
        else if (char === ']' || char === '}')
            depth -= 1;
    }
    return depth;
}
export function parseScalar(raw) {
    const value = stripComment(raw).trim();
    if (value.length === 0)
        return '';
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2)
        return parseDouble(value);
    if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
        return value.slice(1, -1).replaceAll("''", "'");
    }
    if (/^(?:null|~)$/iu.test(value))
        return '';
    if (value.startsWith('[') && value.endsWith(']')) {
        return splitInline(value.slice(1, -1)).map((item) => parseScalar(item));
    }
    if (value.startsWith('{') && value.endsWith('}')) {
        const result = {};
        for (const part of splitInline(value.slice(1, -1))) {
            const colon = mappingColon(part);
            if (colon <= 0)
                continue;
            const key = decodeKey(part.slice(0, colon));
            result[key] = parseScalar(part.slice(colon + 1).trim());
        }
        return result;
    }
    return value;
}
function isMap(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function mergeMaps(base, incoming) {
    for (const [key, value] of Object.entries(incoming)) {
        const previous = base[key];
        base[key] = isMap(previous) && isMap(value) ? mergeMaps(previous, value) : value;
    }
    return base;
}
function tokenize(text) {
    const tokens = [];
    const notes = [];
    const lines = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n').split('\n');
    for (let index = 0; index < lines.length; index += 1) {
        const startLine = index + 1;
        let raw = lines[index] ?? '';
        if (/^[ \t]*$/u.test(raw) || /^[ \t]*#/u.test(raw))
            continue;
        const leading = /^[ \t]*/u.exec(raw)?.[0] ?? '';
        if (leading.includes('\t')) {
            notes.push(`tab indentation on line ${startLine}`);
            continue;
        }
        let combined = stripComment(raw.slice(leading.length)).trimEnd();
        let depth = flowBalance(combined);
        while (depth > 0 && index + 1 < lines.length) {
            index += 1;
            combined += ` ${stripComment((lines[index] ?? '').trim()).trimEnd()}`;
            depth = flowBalance(combined);
        }
        if (depth > 0)
            notes.push(`unterminated flow collection starting on line ${startLine}`);
        const trimmed = combined.trim();
        if (trimmed.length === 0 || trimmed === '---' || trimmed === '...')
            continue;
        tokens.push({ indent: leading.length, text: trimmed.trimStart(), line: startLine });
    }
    return { tokens, notes };
}
class Parser {
    tokens;
    index = 0;
    constructor(tokens) {
        this.tokens = tokens;
    }
    parse() {
        const first = this.tokens[0];
        if (first === undefined)
            return {};
        const value = this.node(first.indent);
        return value;
    }
    node(indent) {
        const token = this.tokens[this.index];
        if (token === undefined)
            return '';
        if (token.text === '-' || token.text.startsWith('- '))
            return this.sequence(indent);
        return this.mapping(indent);
    }
    mapping(indent) {
        const map = {};
        while (this.index < this.tokens.length) {
            const token = this.tokens[this.index];
            if (token === undefined || token.indent < indent)
                break;
            if (token.indent > indent) {
                this.index += 1;
                continue;
            }
            if (token.text === '-' || token.text.startsWith('- '))
                break;
            const colon = mappingColon(token.text);
            if (colon <= 0) {
                this.index += 1;
                continue;
            }
            const key = decodeKey(token.text.slice(0, colon));
            const rest = token.text.slice(colon + 1).trim();
            this.index += 1;
            let value;
            const next = this.tokens[this.index];
            if (rest.length === 0) {
                if (next !== undefined && next.indent > indent) {
                    value = this.node(next.indent);
                }
                else if (next !== undefined && next.indent === indent && (next.text === '-' || next.text.startsWith('- '))) {
                    value = this.sequence(next.indent);
                }
                else {
                    value = '';
                }
            }
            else if (/^[|>][+-]?$/u.test(rest)) {
                value = '';
                while (this.index < this.tokens.length) {
                    const child = this.tokens[this.index];
                    if (child === undefined || child.indent <= indent)
                        break;
                    this.index += 1;
                }
            }
            else {
                value = parseScalar(rest);
                if (next !== undefined && next.indent > indent) {
                    while (this.index < this.tokens.length) {
                        const child = this.tokens[this.index];
                        if (child === undefined || child.indent <= indent)
                            break;
                        this.index += 1;
                    }
                }
            }
            const previous = map[key];
            map[key] = isMap(previous) && isMap(value) ? mergeMaps(previous, value) : value;
        }
        return map;
    }
    sequence(indent) {
        const list = [];
        while (this.index < this.tokens.length) {
            const token = this.tokens[this.index];
            if (token === undefined || token.indent < indent)
                break;
            if (token.indent > indent) {
                this.index += 1;
                continue;
            }
            if (token.text !== '-' && !token.text.startsWith('- '))
                break;
            const rest = token.text.slice(1).trim();
            this.index += 1;
            if (rest.length === 0) {
                const next = this.tokens[this.index];
                list.push(next !== undefined && next.indent > indent ? this.node(next.indent) : '');
            }
            else {
                const colon = mappingColon(rest);
                if (colon > 0) {
                    const map = {};
                    const afterDash = token.text.slice(1);
                    const dashPadding = afterDash.length - afterDash.trimStart().length;
                    const mappingIndent = indent + 1 + dashPadding;
                    const key = decodeKey(rest.slice(0, colon));
                    const firstRest = rest.slice(colon + 1).trim();
                    const next = this.tokens[this.index];
                    if (firstRest.length === 0) {
                        map[key] = next !== undefined && next.indent > mappingIndent ? this.node(next.indent) : '';
                    }
                    else if (/^[|>][+-]?$/u.test(firstRest)) {
                        map[key] = '';
                        while (this.index < this.tokens.length) {
                            const child = this.tokens[this.index];
                            if (child === undefined || child.indent <= mappingIndent)
                                break;
                            this.index += 1;
                        }
                    }
                    else {
                        map[key] = parseScalar(firstRest);
                        const child = this.tokens[this.index];
                        if (child !== undefined && child.indent > mappingIndent) {
                            const siblings = this.mapping(child.indent);
                            mergeMaps(map, siblings);
                        }
                    }
                    const sibling = this.tokens[this.index];
                    if (sibling !== undefined && sibling.indent === mappingIndent) {
                        mergeMaps(map, this.mapping(mappingIndent));
                    }
                    list.push(map);
                }
                else {
                    list.push(parseScalar(rest));
                    while (this.index < this.tokens.length) {
                        const child = this.tokens[this.index];
                        if (child === undefined || child.indent <= indent)
                            break;
                        this.index += 1;
                    }
                }
            }
        }
        return list;
    }
}
/** Parse a YAML subset from text. */
export function parseYaml(text) {
    const { tokens, notes } = tokenize(text);
    const parsed = new Parser(tokens).parse();
    return { data: isMap(parsed) ? parsed : {}, notes };
}
/** Read a YAML subset from a file without throwing. */
export function readYaml(file) {
    let text;
    try {
        text = readFileSync(file, 'utf8');
    }
    catch {
        return { exists: false, empty: false, data: {}, notes: [] };
    }
    if (text.trim().length === 0)
        return { exists: true, empty: true, data: {}, notes: [] };
    const parsed = parseYaml(text);
    return { exists: true, empty: false, data: parsed.data, notes: parsed.notes, text };
}
export function lookup(data, dottedPath) {
    if (dottedPath.length === 0)
        return undefined;
    let current = data;
    for (const part of dottedPath.split('.')) {
        if (!isMap(current) || !Object.hasOwn(current, part))
            return undefined;
        current = current[part];
    }
    return current;
}
/** Return a scalar config value, treating empty, null, lists and maps as unset. */
export function scalarAt(data, dottedPath) {
    const value = lookup(data, dottedPath);
    if (typeof value !== 'string' || value.trim().length === 0)
        return undefined;
    return value;
}
export function arrayAt(data, dottedPath) {
    const value = lookup(data, dottedPath);
    if (!Array.isArray(value))
        return undefined;
    const strings = value.filter((entry) => typeof entry === 'string' && entry.length > 0);
    return strings.length === value.length && strings.length > 0 ? strings : undefined;
}
export function childKeysAt(data, dottedPath) {
    const value = lookup(data, dottedPath);
    return isMap(value) ? Object.keys(value) : [];
}
//# sourceMappingURL=yaml.js.map