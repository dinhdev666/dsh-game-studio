/**
 * Studio configuration resolution.
 *
 * Precedence is local override, project YAML, legacy text mirror, rigor
 * expansion, then documented default. Invalid enum values are skipped so a
 * typo falls through instead of becoming effective configuration.
 */
import { type ParsedYaml } from './yaml.js';
import { type EngineRow } from './engine.js';
export declare const STUDIO_ENUMS: Readonly<Record<string, readonly string[]>>;
export declare const LOCALLY_OVERRIDABLE: ReadonlySet<string>;
/** Requested `--keys` labels that the resolved-config renderer does not know. */
export declare function unknownConfigKeys(keys: readonly string[]): string[];
export interface Setting {
    readonly value: string;
    readonly source: string;
}
export interface StudioProjectConfig {
    readonly root: string;
    readonly base: ParsedYaml;
    readonly local?: ParsedYaml;
    readonly notes: readonly string[];
}
/** One actionable configuration validation finding. */
export interface ConfigDiagnostic {
    readonly code: 'unknown-key' | 'wrong-shape' | 'invalid-enum' | 'out-of-range';
    readonly severity: 'error' | 'warning';
    readonly path: string;
    readonly file: string;
    readonly line?: number;
    readonly message: string;
}
/** Result of `config validate` and the JSON output of that command. */
export interface ConfigValidationReport {
    readonly root: string;
    readonly valid: boolean;
    readonly diagnostics: readonly ConfigDiagnostic[];
    readonly notes: readonly string[];
}
/** One precedence candidate considered while explaining a setting. */
export interface ConfigCandidate {
    readonly source: string;
    readonly value?: string;
    readonly present: boolean;
    readonly valid: boolean;
    readonly winner: boolean;
    readonly detail?: string;
}
/** Full precedence chain and winner for one dotted setting path. */
export interface ConfigExplanation {
    readonly path: string;
    readonly value: string;
    readonly source: string;
    readonly candidates: readonly ConfigCandidate[];
}
/** Stable JSON envelope for `config resolve --json`. */
export interface ConfigResolveJson {
    readonly root: string;
    readonly keys: readonly string[] | null;
    readonly output: string;
    readonly notes: readonly string[];
}
/** Load the two project configuration files and structural diagnostics. */
export declare function loadStudioConfig(root: string): StudioProjectConfig;
/** Derive a JSON Schema document for project.yaml from the validator metadata. */
export declare function configJsonSchema(): Record<string, unknown>;
/** Validate project.yaml and project.local.yaml without changing resolution behavior. */
export declare function validateStudioConfig(config: StudioProjectConfig): ConfigValidationReport;
/** Explain the local -> base -> legacy -> rigor -> default chain for one path. */
export declare function explainSetting(config: StudioProjectConfig, path: string): ConfigExplanation;
/** JSON envelope for `config resolve --json`. */
export declare function resolveConfigJson(config: StudioProjectConfig, options?: {
    keys?: readonly string[];
    system?: string;
    engineRows?: readonly EngineRow[];
}): ConfigResolveJson;
export declare function rigorLevel(config: Pick<StudioProjectConfig, 'base'>): string;
/** Resolve one dotted setting path and report where the winning value came from. */
export declare function resolveSetting(config: StudioProjectConfig, path: string): Setting;
/** Render the resolved-config block requested by generated skills. */
export declare function renderResolvedConfig(config: StudioProjectConfig, options?: {
    keys?: readonly string[];
    system?: string;
    engineRows?: readonly EngineRow[];
}): string;
