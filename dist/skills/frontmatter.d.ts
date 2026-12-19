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
/** Parse and validate one packaged SKILL.md document. */
export declare function parseSkillDocument(text: string): ParsedSkill;
