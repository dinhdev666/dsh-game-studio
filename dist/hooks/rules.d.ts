/**
 * Path-scoped studio rules for DSH.
 *
 * Rules live in `<project>/.dsh/rules/*.md`. Their YAML frontmatter lists
 * `paths:` globs; the markdown body is attached to model-visible tool results
 * after an edit touches a matching project file.
 */
import type { StudioWorkspace } from './workspace.js';
export declare const RULE_ADVISORY_TAG = "game-studio-rule-advisory";
export declare const RULE_BRACE_EXPANSION_LIMIT = 256;
export interface StudioRule {
    readonly name: string;
    readonly relPath: string;
    readonly patterns: readonly string[];
    readonly body: string;
    /** Diagnostics for patterns skipped because they were too complex to compile. */
    readonly diagnostics?: readonly string[];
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
/** Expand simple and nested `{a,b}` alternatives, rejecting oversized patterns. */
export declare function expandBraces(pattern: string, limit?: number): string[];
export interface CompiledRuleGlob {
    readonly matcher: RegExp;
    readonly diagnostic?: string;
}
/** Compile one glob, reporting oversized brace patterns instead of stalling. */
export declare function compileRuleGlobDetailed(glob: string): CompiledRuleGlob;
/** Compile one path glob into an anchored, case-sensitive regular expression. */
export declare function compileRuleGlob(glob: string): RegExp;
/** Test a project-relative POSIX path against one `paths:` glob. */
export declare function matchesRuleGlob(pattern: string, relativePath: string): boolean;
/** Drop cached compiled rules; intended for tests and diagnostics. */
export declare function clearHookRuleCache(): void;
/** Return matching rules with each rule listed once and its matched files deduplicated. */
export declare function matchStudioRules(workspace: StudioWorkspace, changedRelativePaths: readonly string[]): RuleMatch[];
export declare function formatRuleAdvisory(matches: readonly RuleMatch[]): string;
export {};
