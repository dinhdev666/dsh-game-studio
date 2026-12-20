/**
 * Frontmatter reader for packaged DSH Game Studio skills.
 *
 * Only the fields the DSH skill registry consumes are parsed. Unknown keys are
 * ignored, matching the registry's forward-compatible behavior.
 */
export interface SkillFrontmatter {
    readonly name: string;
    readonly description: string;
    readonly whenToUse?: string;
    readonly userInvocable: boolean;
    readonly modelInvocable: boolean;
}
export type ParsedSkill = {
    readonly ok: true;
    readonly frontmatter: SkillFrontmatter;
    readonly body: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
export type ParsedSkillFrontmatter = {
    readonly ok: true;
    readonly frontmatter: SkillFrontmatter;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Minimal reader surface satisfied by an open `FileHandle`. */
export interface FrontmatterReader {
    read(buffer: Buffer, offset: number, length: number, position: number): Promise<{
        readonly bytesRead: number;
    }>;
}
/** Parse and validate one packaged SKILL.md document. */
export declare function parseSkillFrontmatter(text: string): ParsedSkillFrontmatter;
/** Parse and validate one packaged SKILL.md document, including its body. */
export declare function parseSkillDocument(text: string): ParsedSkill;
/**
 * Read only the leading frontmatter block. Catalog listing does not need the
 * body, so stop as soon as the closing delimiter has been read.
 */
export declare function readFrontmatterPrefix(reader: FrontmatterReader, chunkSize?: number): Promise<string>;
