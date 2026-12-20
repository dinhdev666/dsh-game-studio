/**
 * Native registry advisory.
 *
 * The entity and technical-requirement registries are append-only: entries may
 * change status but are never deleted or renumbered, and statuses must come
 * from the registry's allowed vocabulary. The check compares the pre-write
 * snapshot with the file left on disk and warns without rolling back.
 */
import { existsSync, readFileSync } from 'node:fs';
const REGISTRIES = new Map([
    ['design/registry/entities.yaml', 'entities'],
    ['docs/architecture/tr-registry.yaml', 'tr'],
]);
function stripInlineComment(value) {
    let quote;
    for (let index = 0; index < value.length; index += 1) {
        const char = value[index];
        if (quote === '"' && char === '\\') {
            index += 1;
            continue;
        }
        if (quote !== undefined) {
            if (char === quote)
                quote = undefined;
            continue;
        }
        if (char === '"' || char === "'")
            quote = char;
        else if (char === '#' && (index === 0 || /\s/u.test(value[index - 1] ?? '')))
            return value.slice(0, index).trimEnd();
    }
    return value.trimEnd();
}
function unquoteYaml(value) {
    const trimmed = stripInlineComment(value).trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (typeof parsed === 'string')
                return parsed;
        }
        catch {
            return trimmed.slice(1, -1);
        }
    }
    if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'"))
        return trimmed.slice(1, -1).replaceAll("''", "'");
    return trimmed;
}
function parseRegistry(text) {
    const entries = new Map();
    const layoutIssues = [];
    const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
    let section;
    let entryIndent;
    let current;
    const commit = () => {
        if (current === undefined)
            return;
        const entry = {
            section: current.section,
            name: current.name,
            ...(current.status === undefined ? {} : { status: current.status }),
            line: current.line,
        };
        entries.set(`${entry.section}\u0000${entry.name}`, entry);
        current = undefined;
    };
    for (let index = 0; index < lines.length; index += 1) {
        const lineNumber = index + 1;
        const raw = (lines[index] ?? '').replace(/\r$/u, '');
        const trimmed = raw.trim();
        if (trimmed.length === 0 || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...')
            continue;
        const indent = raw.length - raw.trimStart().length;
        if (indent === 0 && !raw.startsWith('- ')) {
            const top = /^([A-Za-z_][A-Za-z0-9_-]*):[ \t]*(.*)$/u.exec(raw);
            if (top?.[1] !== undefined) {
                commit();
                section = top[1];
                entryIndent = undefined;
                continue;
            }
            layoutIssues.push({ line: lineNumber, found: raw });
            continue;
        }
        if (section === undefined)
            continue;
        const entryMatch = /^([ ]*)- ([A-Za-z_][A-Za-z0-9_-]*):[ \t]*(.*)$/u.exec(raw);
        if (entryMatch?.[1] !== undefined && entryMatch[2] !== undefined && entryMatch[3] !== undefined) {
            const dashIndent = entryMatch[1].length;
            const key = entryMatch[2];
            const value = unquoteYaml(entryMatch[3]);
            const isEntryKey = (section === 'requirements' && key === 'id') || (['entities', 'items', 'formulas', 'constants'].includes(section) && key === 'name')
                || ['state_ownership', 'forbidden_patterns', 'interface_contracts', 'naming_conventions', 'performance_budgets', 'module_boundaries'].includes(section);
            if (isEntryKey && value.length > 0) {
                if (entryIndent === undefined)
                    entryIndent = dashIndent;
                if (dashIndent === entryIndent) {
                    commit();
                    current = { section, name: value, line: lineNumber };
                    continue;
                }
            }
        }
        if (current !== undefined && indent > (entryIndent ?? 0)) {
            const field = /^[ ]+status:[ \t]*(.*)$/u.exec(raw);
            if (field?.[1] !== undefined)
                current.status = unquoteYaml(field[1]);
        }
    }
    commit();
    return { entries, layoutIssues };
}
function validStatus(registry, status) {
    if (status === undefined)
        return true;
    if (status === 'active' || status === 'deprecated')
        return true;
    if (registry === 'tr')
        return /^superseded-by: TR-[a-z0-9-]+(?:,\s*TR-[a-z0-9-]+)*$/u.test(status);
    return false;
}
function allowedLabel(registry) {
    return registry === 'tr' ? 'active, deprecated, superseded-by: TR-...' : 'active, deprecated';
}
function read(path) {
    try {
        return readFileSync(path, 'utf8');
    }
    catch {
        return undefined;
    }
}
/** Build model-visible registry warnings for snapshots whose file changed. */
export function registryGuardAdvisories(snapshots) {
    const advisories = [];
    for (const snapshot of snapshots) {
        const registry = REGISTRIES.get(snapshot.relative);
        if (registry === undefined || !snapshot.existed || snapshot.content === undefined || !existsSync(snapshot.absolute))
            continue;
        const currentText = read(snapshot.absolute);
        if (currentText === undefined || currentText === snapshot.content)
            continue;
        const before = parseRegistry(snapshot.content);
        const after = parseRegistry(currentText);
        const removed = [];
        for (const [key, oldEntry] of before.entries) {
            if (!after.entries.has(key))
                removed.push(oldEntry);
        }
        const badStatuses = [];
        let allowed = allowedLabel(registry);
        for (const [key, entry] of after.entries) {
            if (entry.status === undefined || validStatus(registry, entry.status))
                continue;
            const old = before.entries.get(key);
            if (old?.status === entry.status)
                continue;
            badStatuses.push({ entry, status: entry.status, allowed });
        }
        const layout = after.layoutIssues.filter((issue) => !before.layoutIssues.some((oldIssue) => oldIssue.line === issue.line && oldIssue.found === issue.found));
        if (removed.length === 0 && badStatuses.length === 0 && layout.length === 0)
            continue;
        const lines = [`=== Registry check on ${snapshot.relative} (a warning; the write goes ahead) ===`];
        if (removed.length > 0) {
            const displayed = removed.slice(0, 5).map((entry) => `${entry.name} (line ${entry.line})`).join(', ');
            const more = removed.length > 5 ? `, and ${removed.length - 5} more` : '';
            lines.push(`- It removes ${removed.length} ${removed.length === 1 ? 'entry' : 'entries'} of the current file: ${displayed}${more}. Entries are never deleted or renumbered: keep each one and change its status instead (the header lists the values).`);
        }
        if (badStatuses.length > 0) {
            allowed = badStatuses[0]?.allowed ?? allowed;
            const displayed = badStatuses.slice(0, 5).map((item) => `${item.entry.name} set to ${item.status} (line ${item.entry.line})`).join(', ');
            const more = badStatuses.length > 5 ? `, and ${badStatuses.length - 5} more` : '';
            lines.push(`- It sets ${badStatuses.length} ${badStatuses.length === 1 ? 'status' : 'statuses'} outside the allowed values (${allowed}): ${displayed}${more}.`);
        }
        if (layout.length > 0) {
            lines.push(`- The registry helper cannot read the layout of the new content at ${layout.length} ${layout.length === 1 ? 'line' : 'lines'}: ${layout.slice(0, 3).map((issue) => `line ${issue.line}: ${issue.found}`).join('; ')}.`);
        }
        lines.push('Fix it in this write, or run `bash .dsh/scripts/registry.sh validate` after writing and fix what it reports.');
        advisories.push(lines.join('\n'));
    }
    return advisories;
}
//# sourceMappingURL=registry-guard.js.map