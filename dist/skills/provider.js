/**
 * Native DSH skill provider for the packaged DSH Game Studio catalog.
 */
import { readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { STUDIO_ID, STUDIO_LAUNCHER, STUDIO_MARKER, toPosixPath } from '../paths.js';
import { parseSkillDocument } from './frontmatter.js';
export const STUDIO_PROVIDER_NAME = STUDIO_ID;
/**
 * Packaged skills sit below a user's project and user skills and alongside
 * other bundled catalogs, so they never shadow a project's own instructions.
 */
export const STUDIO_SKILL_RANK = 550;
const SKILL_FILE = 'SKILL.md';
function aborted(signal) {
    return signal?.aborted === true;
}
function locatorOf(candidate) {
    const locator = candidate.locator;
    if (typeof locator !== 'object' || locator === null)
        return undefined;
    const record = locator;
    if (typeof record.directory !== 'string' || typeof record.path !== 'string')
        return undefined;
    return { directory: record.directory, path: record.path };
}
function isInside(root, candidate) {
    const rel = relative(root, candidate);
    return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
}
/**
 * Build a compact, platform-aware runtime note for skills served directly from
 * the installed package. Once a workspace is initialized its own project skill
 * takes precedence and DSH supplies that project skill's directory instead.
 */
export function runtimePreamble(packageRoot, skillName) {
    const root = toPosixPath(resolve(packageRoot));
    const cli = `${root}/dist/cli.js`;
    return [
        '> **DSH Game Studio runtime.** This skill is provided by the installed DSH Game Studio plugin.',
        `> Before running a studio workflow, check whether this workspace is initialized by looking for \`${STUDIO_MARKER}\`.`,
        `> If it is absent, run \`node "${cli}" init --target .\` with your shell tool, then continue from the initialized workspace.`,
        `> In an initialized workspace the packaged studio guide for this skill is \`.dsh/skills/${skillName}/SKILL.md\`, and studio utilities run through \`node ${STUDIO_LAUNCHER}\`.`,
        '> Studio guardrails are active only in initialized workspaces.',
    ].join('\n');
}
/** Create a provider over the package's generated studio skill tree. */
export function createStudioSkillProvider(options) {
    const root = resolve(options.skillsDir);
    const packageRoot = resolve(options.packageRoot);
    if (!isInside(packageRoot, root)) {
        throw new Error('dsh-game-studio: skillsDir must be inside the plugin package');
    }
    const providerName = options.providerName ?? STUDIO_PROVIDER_NAME;
    const rank = options.rank ?? STUDIO_SKILL_RANK;
    const logger = options.logger;
    async function readCandidate(directory) {
        const path = join(directory, SKILL_FILE);
        if (!isInside(root, directory) || !isInside(root, path))
            return undefined;
        let raw;
        try {
            raw = await readFile(path, 'utf8');
        }
        catch {
            return undefined;
        }
        const parsed = parseSkillDocument(raw);
        if (!parsed.ok) {
            logger?.warn(`dsh-game-studio: skipped ${path}: ${parsed.reason}`);
            return undefined;
        }
        const { frontmatter } = parsed;
        const candidate = {
            name: frontmatter.name,
            description: frontmatter.description,
            ...(frontmatter.whenToUse === undefined ? {} : { whenToUse: frontmatter.whenToUse }),
            invocation: {
                modelInvocable: frontmatter.modelInvocable,
                userInvocable: frontmatter.userInvocable,
            },
            source: 'custom',
            provider: providerName,
            path,
            resourceBase: { kind: 'directory', path: directory },
            rank,
            locator: { directory, path },
        };
        return { candidate, content: parsed.body };
    }
    async function list(options) {
        if (aborted(options?.signal))
            return { candidates: [], complete: false };
        let entries;
        try {
            entries = await readdir(root, { withFileTypes: true });
        }
        catch (error) {
            logger?.warn(`dsh-game-studio: cannot read skill catalog at ${root}: ${String(error)}`);
            return { candidates: [], complete: false };
        }
        const candidates = [];
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
            if (!entry.isDirectory())
                continue;
            if (aborted(options?.signal))
                return { candidates, complete: false };
            const record = await readCandidate(join(root, entry.name));
            if (record !== undefined)
                candidates.push(record.candidate);
        }
        return { candidates, complete: true };
    }
    async function get(candidate, options = {}) {
        if (aborted(options.signal))
            return undefined;
        const locator = locatorOf(candidate);
        if (locator === undefined)
            return undefined;
        const record = await readCandidate(locator.directory);
        if (record === undefined)
            return undefined;
        const content = `${runtimePreamble(packageRoot, record.candidate.name)}\n\n${record.content}\n`;
        return { ...record.candidate, content };
    }
    return { name: providerName, list, get };
}
//# sourceMappingURL=provider.js.map