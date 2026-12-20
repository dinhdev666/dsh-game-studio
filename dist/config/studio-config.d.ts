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
/** Load the two project configuration files and structural diagnostics. */
export declare function loadStudioConfig(root: string): StudioProjectConfig;
export declare function rigorLevel(config: Pick<StudioProjectConfig, 'base'>): string;
/** Resolve one dotted setting path and report where the winning value came from. */
export declare function resolveSetting(config: StudioProjectConfig, path: string): Setting;
/** Render the resolved-config block requested by generated skills. */
export declare function renderResolvedConfig(config: StudioProjectConfig, options?: {
    keys?: readonly string[];
    system?: string;
    engineRows?: readonly EngineRow[];
}): string;
