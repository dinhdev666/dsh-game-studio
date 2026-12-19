/**
 * Path-scoped studio rules for DSH.
 *
 * Rules live in `<project>/.dsh/rules/*.md`. Their YAML frontmatter lists
 * `paths:` globs; the markdown body is attached to model-visible tool results
 * after an edit touches a matching project file.
 */
import type { StudioWorkspace } from './workspace.js';
export declare const RULE_ADVISORY_TAG = "game-studio-rule-advisory";
export interface StudioRule {
    readonly name: string;
    readonly relPath: string;
    readonly patterns: readonly string[];
    readonly body: string;
}
export interface RuleMatch {
    readonly rule: StudioRule;
    readonly files: readonly string[];
}
interface ParsedRule {
    readonly patterns: readonly string[];
    readonly body: string;
}
/** Read the `paths:` frontmatter field from one rule document. */
export declare function parseRuleDocument(text: string): ParsedRule | undefined;
/** Expand simple and nested `{a,b}` alternatives. */
export declare function expandBraces(pattern: string): string[];
/** Compile one path glob into an anchored, case-sensitive regular expression. */
export declare function compileRuleGlob(glob: string): RegExp;
/** Test a project-relative POSIX path against one `paths:` glob. */
export declare function matchesRuleGlob(pattern: string, relativePath: string): boolean;
/** Return matching rules with each rule listed once and its matched files deduplicated. */
export declare function matchStudioRules(workspace: StudioWorkspace, changedRelativePaths: readonly string[]): RuleMatch[];
export declare function formatRuleAdvisory(matches: readonly RuleMatch[]): string;
export {};
