/**
 * Frontmatter reader for packaged DSH Game Studio skills.
 *
 * Only the fields the DSH skill registry consumes are parsed. Unknown keys are
 * ignored, matching the registry's forward-compatible behavior.
 */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRONTMATTER_PREFIX = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u;
/** Split a leading YAML frontmatter block from the markdown body. */
function splitFrontmatter(text) {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (!normalized.startsWith('---\n'))
        return undefined;
    const lines = normalized.split('\n');
    for (let index = 1; index < lines.length; index += 1) {
        if (lines[index] === '---') {
            return { block: lines.slice(1, index).join('\n'), body: lines.slice(index + 1).join('\n') };
        }
    }
    return undefined;
}
function unquoteDouble(value) {
    let result = '';
    for (let index = 0; index < value.length; index += 1) {
        const char = value[index];
        if (char !== '\\') {
            result += char;
            continue;
        }
        const next = value[index + 1];
        index += 1;
        if (next === undefined)
            break;
        if (next === 'n')
            result += '\n';
        else if (next === 'r')
            result += '\r';
        else if (next === 't')
            result += '\t';
        else
            result += next;
    }
    return result;
}
function isClosed(value, quote) {
    for (let index = 1; index < value.length; index += 1) {
        const char = value[index];
        if (quote === '"' && char === '\\') {
            index += 1;
            continue;
        }
        if (char === quote) {
            if (quote === "'" && value[index + 1] === "'") {
                index += 1;
                continue;
            }
            return true;
        }
    }
    return false;
}
function closingQuote(value, quote) {
    for (let index = 1; index < value.length; index += 1) {
        const char = value[index];
        if (quote === '"' && char === '\\') {
            index += 1;
            continue;
        }
        if (char === quote) {
            if (quote === "'" && value[index + 1] === "'") {
                index += 1;
                continue;
            }
            return index;
        }
    }
    return -1;
}
function decodeScalar(raw) {
    const value = raw.trim();
    if (value.startsWith('"')) {
        const end = closingQuote(value, '"');
        return unquoteDouble(value.slice(1, end === -1 ? undefined : end));
    }
    if (value.startsWith("'")) {
        const end = closingQuote(value, "'");
        return value.slice(1, end === -1 ? undefined : end).replaceAll("''", "'");
    }
    return value.replace(/[ \t]+#.*$/u, '').trim();
}
function parseScalarFields(block) {
    const lines = block.split('\n');
    const fields = new Map();
    let index = 0;
    while (index < lines.length) {
        const line = lines[index] ?? '';
        const match = /^([A-Za-z][\w-]*):[ \t]*(.*)$/u.exec(line);
        if (match === null) {
            index += 1;
            continue;
        }
        const key = match[1] ?? '';
        let raw = (match[2] ?? '').trim();
        index += 1;
        if (raw === '' || raw === '|' || raw === '>' || raw === '|-' || raw === '>-' || raw === '|+' || raw === '>+') {
            continue;
        }
        const quote = raw.startsWith('"') ? '"' : raw.startsWith("'") ? "'" : undefined;
        if (quote !== undefined) {
            while (!isClosed(raw, quote) && index < lines.length) {
                raw += ` ${(lines[index] ?? '').trim()}`;
                index += 1;
            }
        }
        fields.set(key, decodeScalar(raw));
    }
    return fields;
}
function parseBoolean(fields, key, fallback) {
    const value = fields.get(key)?.toLowerCase();
    if (value === 'true')
        return true;
    if (value === 'false')
        return false;
    return fallback;
}
/** Parse and validate one packaged SKILL.md document. */
export function parseSkillFrontmatter(text) {
    const split = splitFrontmatter(text);
    if (split === undefined)
        return { ok: false, reason: 'missing YAML frontmatter' };
    const fields = parseScalarFields(split.block);
    const name = fields.get('name');
    const description = fields.get('description');
    if (name === undefined || name.length === 0)
        return { ok: false, reason: 'frontmatter requires a name' };
    if (!SKILL_NAME.test(name))
        return { ok: false, reason: `invalid skill name "${name}"` };
    if (description === undefined || description.length === 0) {
        return { ok: false, reason: 'frontmatter requires a description' };
    }
    const whenToUse = fields.get('whenToUse');
    return {
        ok: true,
        frontmatter: {
            name,
            description,
            ...(whenToUse === undefined || whenToUse.length === 0 ? {} : { whenToUse }),
            userInvocable: parseBoolean(fields, 'user-invocable', true),
            modelInvocable: !parseBoolean(fields, 'disable-model-invocation', false),
        },
    };
}
/** Parse and validate one packaged SKILL.md document, including its body. */
export function parseSkillDocument(text) {
    const split = splitFrontmatter(text);
    if (split === undefined)
        return { ok: false, reason: 'missing YAML frontmatter' };
    const parsed = parseSkillFrontmatter(text);
    if (!parsed.ok)
        return parsed;
    const body = split.body.trim();
    if (body.length === 0)
        return { ok: false, reason: 'empty skill body' };
    return { ok: true, frontmatter: parsed.frontmatter, body };
}
/**
 * Read only the leading frontmatter block. Catalog listing does not need the
 * body, so stop as soon as the closing delimiter has been read.
 */
export async function readFrontmatterPrefix(reader, chunkSize = 4096) {
    const chunks = [];
    let position = 0;
    for (;;) {
        const buffer = Buffer.allocUnsafe(chunkSize);
        const { bytesRead } = await reader.read(buffer, 0, chunkSize, position);
        if (bytesRead <= 0)
            break;
        chunks.push(buffer.subarray(0, bytesRead));
        position += bytesRead;
        const text = Buffer.concat(chunks).toString('utf8');
        const match = FRONTMATTER_PREFIX.exec(text);
        if (match !== null)
            return match[0];
    }
    return Buffer.concat(chunks).toString('utf8');
}
//# sourceMappingURL=frontmatter.js.map