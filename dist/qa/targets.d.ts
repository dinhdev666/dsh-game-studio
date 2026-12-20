/** Target discovery and document parsing for skills and role cards. */
import type { QaEvidenceIssue, QaScope } from './types.js';
export interface TargetFile {
    readonly path: string;
    readonly relativePath: string;
    readonly content: string;
}
export interface SkillTarget {
    readonly name: string;
    readonly skillPath: string;
    readonly references: readonly TargetFile[];
    /** Unreadable, unsafe, oversized or intentionally skipped evidence under the skill. */
    readonly issues: readonly QaEvidenceIssue[];
}
export interface AgentTarget {
    readonly name: string;
    readonly path: string;
}
export interface Frontmatter {
    readonly present: boolean;
    readonly closed: boolean;
    readonly body: string;
    readonly bodyStartLine: number;
    readonly keys: ReadonlyMap<string, string>;
    readonly duplicateKeys: readonly string[];
    readonly invalidLines: readonly number[];
}
/** Parse top-level frontmatter fields; nested metadata is intentionally opaque. */
export declare function parseFrontmatter(text: string): Frontmatter;
export declare function frontmatterValue(frontmatter: Frontmatter, key: string): string | undefined;
/** Resolve one skill, including every regular Markdown file under references/. */
export declare function readSkillTarget(skillsDir: string, name: string): SkillTarget | undefined;
export declare function readAgentTarget(agentsDir: string, name: string): AgentTarget | undefined;
export declare function listSkillNames(skillsDir: string): string[];
/** Every folder under skills/, including a broken folder with no readable SKILL.md. */
export declare function listSkillDirectoryNames(skillsDir: string): string[];
export declare function listAgentNames(agentsDir: string): string[];
export declare function targetRootLabel(scope: QaScope): string;
